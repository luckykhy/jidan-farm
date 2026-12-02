// 规则引擎：纯函数，输入归一化后的农场状态，输出「本轮要做的事」。
// 不碰浏览器、不碰网络，所以可以脱离线上环境单测。
//
// 设计约束（对齐「自动正常玩」）：
// - 只产出游戏里本来就存在的动作（点按钮），不产生改存档类动作。
// - 每块地一轮最多一个动作，避免同一块地反复横跳。
// - 带冷却记忆：刚浇过的地不会因为读数延迟被连浇十次。

export const DEFAULTS = {
  moistureLow: 35,      // 水分低于此值才浇水
  moistureCritical: 15, // 低于此值优先抢救（插队到除虫前面）
  maxActions: 30,       // 单轮动作上限，防止超人级爆发
  keepSeeds: 2,         // 卖种子时每种至少留几份
  harvestFirst: true,   // 成熟优先收，避免过熟掉产
  sowEmpty: true,       // 空地自动播种
  // —— 下面几项对应线上「农场物语」的真实机制；夹具不设这些就走默认 ——
  harvestAll: false,    // 成熟地块够多时一次「收全部」，省体力也省动作数
  harvestAllMin: 3,
  energyReserve: 0,     // 体力低于此值时只做免费动作（收获/签到/兑换/卖货）
  maxWaterPerCycle: 0,  // >0 = 每茬浇水次数硬上限（线上是 10，超了游戏会拒）
  unlockPlots: false,   // 是否自动开垦未解锁地块（要花软币，默认不碰）
};

// 动作优先级：数值越小越先做
const PRIORITY = {
  harvest: 0,
  harvestAll: 0,
  claimDaily: 0,
  claimQuest: 1,
  rescueWater: 1,
  pesticide: 2,
  weeder: 3,
  water: 4,
  sow: 5,
  unlock: 6,
  sellSeeds: 7,
  buySeeds: 8,
};

// 线上体力消耗：收获/施肥免费，浇水除草除虫各 1，播种 2，铲地 3
export const ENERGY_COST = { plant: 2, water: 1, weed: 1, pest: 1, harvest: 0, fertilize: 0, clear: 3 };
const COST_OF = {
  water: ENERGY_COST.water, rescueWater: ENERGY_COST.water, weeder: ENERGY_COST.weed,
  pesticide: ENERGY_COST.pest, sow: ENERGY_COST.plant, clear: ENERGY_COST.clear,
  harvest: 0, harvestAll: 0, claimDaily: 0, claimQuest: 0, sellSeeds: 0, buySeeds: 0, unlock: 0,
};

export function createMemory() {
  return { lastAt: new Map(), stats: { cycles: 0, harvested: 0, watered: 0, sowed: 0, coinsSpent: 0, coinsEarned: 0 } };
}

const key = (a) => `${a.type}:${a.plot ?? a.seed ?? a.item ?? a.questId ?? '-'}`;

export function decide(state, opts = {}, memory = createMemory()) {
  const cfg = { ...DEFAULTS, ...opts };
  const now = state.nowMs ?? Date.now();
  const raw = [];

  // 1. 地块：逐块按状态机决定一个动作
  for (const p of state.plots || []) {
    if (p.stage === 'mature' || p.ready === true) {
      raw.push({ type: 'harvest', plot: p.id, crop: p.crop, why: '成熟可收' });
      continue;
    }
    if (p.stage === 'locked') {
      if (cfg.unlockPlots) raw.push({ type: 'unlock', plot: p.id, why: '开垦新地' });
      continue;
    }
    if (p.stage === 'withered' || p.dead) {
      raw.push({ type: 'clear', plot: p.id, crop: p.crop, why: '枯死需清理' });
      continue;
    }
    // 每茬浇水有硬上限，超了游戏会拒（线上是 10 次/茬）
    const waterMaxed = cfg.maxWaterPerCycle > 0 && (p.waterCount ?? 0) >= cfg.maxWaterPerCycle;
    if (!waterMaxed && p.moisture <= cfg.moistureCritical) {
      raw.push({ type: 'rescueWater', plot: p.id, moisture: p.moisture, why: `水分 ${p.moisture} 危急` });
      continue;
    }
    if ((p.pests ?? 0) > 0) {
      raw.push({ type: 'pesticide', plot: p.id, pests: p.pests, why: `虫害 ${p.pests}` });
      continue;
    }
    if ((p.weeds ?? 0) > 0) {
      raw.push({ type: 'weeder', plot: p.id, weeds: p.weeds, why: `杂草 ${p.weeds}` });
      continue;
    }
    if (!waterMaxed && p.moisture <= cfg.moistureLow) {
      raw.push({ type: 'water', plot: p.id, moisture: p.moisture, why: `水分 ${p.moisture} 偏低` });
      continue;
    }
    if (p.stage === 'empty' && cfg.sowEmpty) {
      const seed = pickSeed(state, cfg);
      if (seed) raw.push({ type: 'sow', plot: p.id, seed, why: `空地播种 ${seed}` });
    }
  }

  // 成熟地块扎堆时改走「收全部」：一次点击搞定，省动作数也更像人（有批量按钮就用）
  const ripe = raw.filter((a) => a.type === 'harvest');
  if (cfg.harvestAll && ripe.length >= cfg.harvestAllMin) {
    for (const a of ripe) raw.splice(raw.indexOf(a), 1);
    raw.unshift({ type: 'harvestAll', count: ripe.length, why: `${ripe.length} 块成熟，一键收全部` });
  }

  // 2. 经济：种子盈余卖钱 / 缺种子且有金币则买
  const economy = planEconomy(state, cfg, memory, now);
  raw.push(...economy);

  // 3. 每日签到 / 可领任务（游戏里存在就顺手点，不存在会被执行层跳过）
  if (state.daily?.claimable) raw.push({ type: 'claimDaily', why: '今日可领取' });
  for (const q of state.quests?.claimable || []) raw.push({ type: 'claimQuest', questId: q, why: '任务可领' });

  // 体力闸门：体力不足时只保留免费动作，避免点了被拒还刷 toast
  const energy = state.resources?.energy;
  if (energy != null && cfg.energyReserve > 0) {
    const paid = raw.filter((a) => (COST_OF[a.type] ?? 0) > 0);
    const needed = paid.reduce((s, a) => s + COST_OF[a.type], 0);
    if (energy - needed < cfg.energyReserve) {
      let budget = Math.max(0, energy - cfg.energyReserve);
      for (const a of paid) {
        const c = COST_OF[a.type] ?? 0;
        if (c > budget) { raw.splice(raw.indexOf(a), 1); continue; }
        budget -= c;
      }
    }
  }

  // 冷却 + 每块地一轮一次 + 优先级排序 + 截断
  const seen = new Set();
  const out = [];
  raw.sort((a, b) => (PRIORITY[a.type] ?? 9) - (PRIORITY[b.type] ?? 9));
  for (const a of raw) {
    const k = key(a);
    if (a.plot && seen.has(a.plot)) continue;      // 同一块地一轮只做一件事
    if (seen.has(k)) continue;
    const last = memory.lastAt.get(k);
    if (last && now - last < (a.type === 'water' ? 90_000 : 30_000)) continue;
    seen.add(k);
    if (a.plot) seen.add(a.plot);
    out.push(a);
    if (out.length >= cfg.maxActions) break;
  }
  return out;
}

// 选种子：手上有的里面挑价值最高的。keepSeeds 只用于「卖」的判断，
// 不拦「种」——有空地却守着种子不种，是亏的。
function pickSeed(state, cfg) {
  const owned = Object.entries(state.inventory?.seeds || {})
    .filter(([, qty]) => qty > 0)
    .sort((a, b) => (state.seedValue?.[b[0]] ?? 0) - (state.seedValue?.[a[0]] ?? 0) || b[1] - a[1]);
  return owned[0]?.[0] || null;
}

function planEconomy(state, cfg, memory, now) {
  const acts = [];
  const seeds = state.inventory?.seeds || {};
  const emptyPlots = (state.plots || []).filter((p) => p.stage === 'empty').length;
  const coins = state.resources?.coins ?? 0;

  // 手里种子比「将来要播种的地块 + 每种留底」还多 → 卖掉多余的换金币。
  // 用地块总数而不是当前空地数：正在长的地收完还要再种，提前卖掉会把自己饿死。
  const totalSeeds = Object.values(seeds).reduce((s, n) => s + n, 0);
  const needSeed = (state.plots || []).length;
  if (totalSeeds > needSeed + Object.keys(seeds).length * cfg.keepSeeds) {
    const surplus = Object.entries(seeds)
      .map(([seed, qty]) => ({ seed, extra: qty - cfg.keepSeeds }))
      .filter((x) => x.extra > 0)
      .sort((a, b) => b.extra - a.extra)[0];
    if (surplus) acts.push({ type: 'sellSeeds', seed: surplus.seed, qty: Math.min(surplus.extra, 5), why: '种子盈余' });
  }

  // 空地多于手上种子，且商店有货、金币够、等级够 → 买种子（正常游戏内消费）
  if (emptyPlots > totalSeeds && state.shop?.length) {
    const buy = state.shop
      .filter((i) => i.kind === 'seed' && i.stock > 0 && i.price <= coins
        && (i.level == null || state.level == null || i.level <= state.level))
      .sort((a, b) => (state.seedValue?.[b.key ?? b.name] ?? 0) - (state.seedValue?.[a.key ?? a.name] ?? 0))[0];
    if (buy) acts.push({ type: 'buySeeds', item: buy.key || buy.name, seed: buy.key || buy.name, qty: Math.min(emptyPlots - totalSeeds, buy.maxPerOrder ?? 5), price: buy.price, why: '空地多于种子' });
  }
  return acts;
}

// act 成功后回写记忆，供下一轮冷却判断
export function remember(memory, action, now = Date.now()) {
  memory.lastAt.set(key(action), now);
  const s = memory.stats;
  if (action.type === 'harvest') s.harvested++;
  if (action.type === 'harvestAll') s.harvested += action.count || 0;
  if (action.type === 'unlock') s.unlocked = (s.unlocked || 0) + 1;
  if (action.type === 'water' || action.type === 'rescueWater') s.watered++;
  if (action.type === 'sow') s.sowed++;
  if (action.type === 'buySeeds') s.coinsSpent += (action.price || 0) * (action.qty || 1);
  return memory;
}
