// 线上农场驱动（/farm 是把游戏内嵌在 iframe 里的 /farm-app 独立应用）。
//
// 两条执行路径，默认走真点击：
//   click —— 点 #dock 的工具按钮，再点 .plot[data-i]，和人手玩完全同一条派发链
//            （render.farm 的 intentFor → FARM.actions.xxx）
//   api   —— 直接调 FARM.actions.xxx(...)。商店买种、卖货、任务领取这类
//            要先开面板再点条目的，用 api 更稳；它同样是游戏自己的写入口
//
// 两条路都只调用游戏自身的动作函数，绝不写 FARM.state、不碰存档 JSON。

import { info, warn } from './log.js';

export const FARM_FRAME_URL = /farm-app\/index\.html/;

/** 等 iframe 里的游戏就绪（FARM.state 可用） */
export async function gameFrame(page, cfg = {}) {
  const timeout = cfg.navTimeoutMs || 30000;
  const deadline = Date.now() + timeout;
  let frame = null;
  while (Date.now() < deadline) {
    frame = page.frames().find((f) => FARM_FRAME_URL.test(f.url()));
    if (frame) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!frame) throw new Error('没找到农场 iframe（/farm-app）');
  await frame.waitForFunction(() => window.FARM && window.FARM.state && window.FARM.actions, null, { timeout });
  return frame;
}

// 在页面上下文里跑：只读 FARM.state / FARM.data，返回归一化前的原始快照
const READER = () => {
  const F = window.FARM;
  if (!F || !F.state) return { error: 'FARM 未就绪' };
  const s = F.state;
  const crops = (F.data && F.data.crops && F.data.crops.all) ? F.data.crops.all() : [];
  const inv = F.sys && F.sys.inv;
  const seeds = {};
  for (const c of crops) seeds[c.id] = inv && inv.seedsOf ? inv.seedsOf(c.id) : 0;
  const items = (F.data && F.data.items && F.data.items.all) ? F.data.items.all() : [];
  const bag = {};
  for (const it of items) bag[it.id] = (s.bag && s.bag.items && s.bag.items[it.id]) || 0;
  let signin = { available: false, streak: 0 };
  try { if (F.sys.quest && F.sys.quest.checkSignin) signin = F.sys.quest.checkSignin(); } catch (e) {}
  let claimable = [];
  try {
    const qs = (F.sys.quest && F.sys.quest.list) ? F.sys.quest.list() : [];
    claimable = (Array.isArray(qs) ? qs : []).filter((q) => F.sys.quest.canClaim(q.id)).map((q) => q.id);
  } catch (e) {}
  return {
    version: F.VERSION || null,
    level: s.wallet.level, exp: s.wallet.exp,
    coin: s.wallet.coin, energy: { cur: s.wallet.energy.cur, max: s.wallet.energy.max },
    points: s.points ? s.points.balance : 0,
    bagCap: s.bag ? s.bag.cap : 0,
    farm: { rows: s.farm.rows, cols: s.farm.cols, unlocked: s.farm.unlocked },
    weather: s.weather ? s.weather.current : null,
    stats: s.stats || {},
    signin, claimable,
    seeds,
    bag,
    plots: s.farm.plots.map((p) => ({
      i: p.i, state: p.state, cropId: p.cropId, progress: p.progress,
      moisture: p.moisture, weed: !!p.weed, pest: !!p.pest,
      waterCount: p.waterCount || 0, needsWater: p.needsWater || 1,
      readyAt: p.readyAt, fert: p.fert,
    })),
    crops: crops.map((c) => ({
      id: c.id, name: c.name, tier: c.tier, unlockLevel: c.unlockLevel, growMin: c.growMin,
      sell: c.sell, seedCost: c.seedCost, qty: c.qty, needWater: c.needWater, xp: c.xp, points: c.points,
    })),
  };
};

export async function readLive(frame) {
  const snap = await frame.evaluate(READER);
  if (snap.error) throw new Error('读状态失败：' + snap.error);
  return snap;
}

/** 金币/小时收益，用来决定种什么 */
export const coinPerHour = (c) => (c.growMin > 0 ? (c.sell * c.qty) / (c.growMin / 60) : 0);

/** 快照 → rules.js 认识的形状 */
export function toRulesState(snap) {
  const seedValue = {};
  const shop = [];
  for (const c of snap.crops) {
    seedValue[c.id] = coinPerHour(c);
    shop.push({ name: c.name, key: c.id, kind: 'seed', price: c.seedCost, stock: 99, level: c.unlockLevel });
  }
  return {
    nowMs: Date.now(),
    resources: { coins: snap.coin, energy: snap.energy.cur, water: null },
    level: snap.level,
    plots: snap.plots.map((p) => ({
      id: p.i,
      crop: p.cropId,
      stage: p.state === 'ripe' ? 'mature' : p.state,
      moisture: Math.round(p.moisture),
      weeds: p.weed ? 1 : 0,
      pests: p.pest ? 1 : 0,
      progress: Math.round((p.progress || 0) * 100),
      ready: p.state === 'ripe',
      waterCount: p.waterCount,
      needsWater: p.needsWater,
    })),
    inventory: { seeds: snap.seeds },
    shop,
    seedValue,
    daily: { claimable: !!snap.signin.available },
    quests: { claimable: snap.claimable },
    cropNames: Object.fromEntries(snap.crops.map((c) => [c.id, c.name])),
    raw: snap,
  };
}

// 工具按钮 → 我们的动作类型
const TOOL_OF = {
  water: 'water', rescueWater: 'water', weeder: 'weed', pesticide: 'pest',
  harvest: 'harvest', clear: 'clear',
};

/** 真点击：选工具 + 点地块 */
async function clickAct(frame, action) {
  const tool = TOOL_OF[action.type];
  if (tool) {
    await frame.locator(`#dock button[data-tool="${tool}"]`).first().click({ timeout: 4000 });
    await frame.locator(`.plot[data-i="${action.plot}"]`).first().click({ timeout: 4000 });
    return { ok: true, via: 'click' };
  }
  if (action.type === 'sow') {
    await frame.locator('#dock button[data-tool="seed"]').first().click({ timeout: 4000 });
    const name = action.cropName || action.seed;
    const row = frame.locator(`.farm-pop[data-group="seed"] .list-row:has(.lr-title:text-is("${name}"))`).first();
    if (!(await row.count())) { await frame.locator('body').press('Escape').catch(() => {}); throw new Error('种子弹层里找不到 ' + name); }
    await row.click({ timeout: 4000 });
    await frame.locator(`.plot[data-i="${action.plot}"]`).first().click({ timeout: 4000 });
    return { ok: true, via: 'click' };
  }
  if (action.type === 'unlock') {
    await frame.locator(`.plot[data-i="${action.plot}"]`).first().click({ timeout: 4000 });
    return { ok: true, via: 'click' };
  }
  if (action.type === 'harvestAll') {
    await frame.locator('#dock button[data-act="harvestAll"]').first().click({ timeout: 4000 });
    return { ok: true, via: 'click' };
  }
  return null; // 交给 api 路径
}

/** API 路径：调游戏自己的动作函数（不写 state、不碰存档） */
async function apiAct(frame, action) {
  const call = ({ type, plot, seed, item, qty, questId }) => {
    const A = window.FARM.actions;
    switch (type) {
      case 'harvest': return A.harvest(plot);
      case 'harvestAll': return A.harvestAll();
      case 'water': case 'rescueWater': return A.water(plot);
      case 'weeder': return A.clearWeed(plot);
      case 'pesticide': return A.clearPest(plot);
      case 'clear': return A.clearPlot(plot);
      case 'sow': return A.plant(plot, seed);
      case 'unlock': return A.unlockPlot(plot);
      case 'buySeeds': return A.buySeed(seed || item, qty || 1);
      case 'sellSeeds': return A.sellItem('seed_' + seed, qty || 1);
      case 'sellItem': return A.sellItem(item, qty || 1);
      case 'exchangeCrop': return A.exchangeCrop(seed || item, qty || 1);
      case 'claimDaily': return A.doSignin();
      case 'claimQuest': return A.claimQuest(questId);
      default: return { ok: false, msg: '未知动作 ' + type };
    }
  };
  const res = await frame.evaluate(call, action);
  return { ok: !!(res && res.ok), via: 'api', msg: (res && res.msg) || '' };
}

export async function liveAct(frame, action, mode = 'click') {
  try {
    if (mode === 'click') {
      const r = await clickAct(frame, action);
      if (r) return { ...r, ok: true };
    }
    return await apiAct(frame, action);
  } catch (e) {
    warn('执行失败，回退 api', { type: action.type, plot: action.plot, msg: String(e.message).slice(0, 90) });
    try { return await apiAct(frame, action); } catch (e2) { return { ok: false, msg: String(e2.message).slice(0, 120) }; }
  }
}

/** 让游戏立刻写盘并上传云档（走它自己的 save/sync，不自己发请求） */
export async function flushSave(frame) {
  return frame.evaluate(() => {
    try {
      if (window.FARM.sys.save) window.FARM.sys.save.save();
      // 记录本次推送的云端指纹，pullCloudIfChanged 用它区分「别人写了」和「我自己推的」
      const s = window.FARM.state;
      const memo = (window.__farmBotSync = window.__farmBotSync || { cloudFp: '' });
      memo.cloudFp = ((s.meta && s.meta.lastSavedAt) || 0) + '@' + ((s.meta && s.meta.lastTickAt) || 0);
      if (window.FARM.sys.sync && window.FARM.sys.sync.markDirty) window.FARM.sys.sync.markDirty();
      if (window.FARM.sys.sync && window.FARM.sys.sync.flush) window.FARM.sys.sync.flush('exit');
      return { ok: true, fp: memo.cloudFp };
    } catch (e) { return { ok: false, msg: String(e.message) }; }
  });
}

/** 关掉本窗口游戏的周期云上传：机器人只在动作批次后主动 flush，
 *  避免它拿着内存里的旧状态每 12s 覆盖一次云档（把用户在浏览器里改的数值冲掉） */
export async function disablePeriodicUpload(frame) {
  return frame.evaluate(() => {
    try {
      if (window.FARM.sys && window.FARM.sys.sync) {
        window.FARM.sys.sync.tick = function () {};
        return { ok: true };
      }
    } catch (e) { /* 忽略 */ }
    return { ok: false };
  });
}

/**
 * 在机器人窗口内安装「增量合并」flush 补桩（与修改器同一套机制）：
 * 推送前把「内存 − 云基线」的增量加到云档现值上（仅 coin/exp/points 三个计数器），
 * 保证机器人上传的是「云端现值 + 机器人的增量」——用户在浏览器里改的数值不会被回退。
 */
export async function installCloudMerge(frame) {
  return frame.evaluate(async () => {
    const F = window.FARM;
    if (!F || !F.sys || !F.sys.sync) return { ok: false, reason: 'FARM 未就绪' };
    const sy = F.sys.sync;
    const memo = (window.__farmBotSync = window.__farmBotSync || { cloudFp: '', baseline: null, forceAbs: false });
    const cVal = (s, k) => (k === 'points' ? s.points.balance : s.wallet[k]);
    const cSet = (s, k, v) => { if (k === 'points') s.points.balance = v; else s.wallet[k] = v; };
    const baseOf = (x) => ({ coin: cVal(x, 'coin'), exp: cVal(x, 'exp'), points: cVal(x, 'points') });

    async function fetchCloud() {
      const r = await fetch('/farm/api/state', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (!d || d.ok !== true) throw new Error('bad payload');
      return d.state || null;
    }

    async function mergeCounters() {
      const s = F.state;
      if (!s) return 'skip';
      if (memo.forceAbs) { memo.forceAbs = false; memo.baseline = baseOf(s); return 'absolute'; }
      let cloud = null;
      try { cloud = await fetchCloud(); } catch (e) { return 'skip'; }
      if (!cloud || !cloud.meta) { memo.baseline = baseOf(s); return 'skip'; }
      // 首次基线取内存（与修改器同一语义：我的增量只量自己之后的动作）
      if (!memo.baseline) { memo.baseline = baseOf(s); return 'clean'; }
      // 时间戳门卫：云档不比内存新时不吸收（内存有未落云的新改动），按内存现值推送；
      // 别人的改动由每轮的 pullCloudIfChanged（指纹采纳）负责吸收
      const memTs = Math.max(s.meta.lastTickAt || 0, s.meta.lastSavedAt || 0);
      const cloudTs = Math.max(cloud.meta.lastTickAt || 0, cloud.meta.lastSavedAt || 0);
      if (cloudTs <= memTs) { memo.baseline = baseOf(s); return "as-is"; }
      let merged = false;
      for (const k of ['coin', 'exp', 'points']) {
        const delta = cVal(s, k) - memo.baseline[k];
        cSet(s, k, cVal(cloud, k) + delta);
        if (delta !== 0) merged = true;
      }
      memo.baseline = baseOf(s);
      return merged ? 'merged' : 'clean';
    }

    if (!sy.__botMergePatched) {
      sy.__botMergePatched = true;
      const orig = sy.flush.bind(sy);
      sy.flush = function (reason) {
        return mergeCounters().then(() => orig(reason)).then((r) => {
          // 推送成功才把基线推进到内存现值；失败保留旧基线，下次按同增量重试
          memo.baseline = baseOf(F.state);
          return r;
        });
      };
    }
    let init = 'clean';
    try { init = await mergeCounters(); } catch (e) { init = 'skip'; }
    return { ok: true, init };
  });
}

const cloudFpOf = (m) => (((m && m.lastSavedAt) || 0) + '@' + ((m && m.lastTickAt) || 0));

/**
 * 云端对账：云档指纹自上次记录后变了（别人写过）→ importText 采纳为新基底。
 * 首次调用只记基线不采纳（boot 时游戏自己的 preload 已做过云/本地取舍）。
 * 这一条保证「用户在浏览器里改的数值」≤1 个扫描周期内对机器人生效，
 * 且机器人后续上传自动携带这些改动。
 */
export async function pullCloudIfChanged(frame) {
  return frame.evaluate(() => {
    const F = window.FARM;
    if (!F || !F.sys || !F.sys.save) return { ok: false, reason: 'FARM 未就绪' };
    const memo = (window.__farmBotSync = window.__farmBotSync || { cloudFp: '' });
    const fpOf = (m) => (((m && m.lastSavedAt) || 0) + '@' + ((m && m.lastTickAt) || 0));
    return fetch('/farm/api/state', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
      .then((d) => {
        if (!d || d.ok !== true) return { ok: true, pulled: false, reason: 'bad-payload' };
        const c = d.state;
        if (!c || !c.meta) { memo.cloudFp = ''; return { ok: true, pulled: false, reason: 'no-cloud' }; }
        const fp = fpOf(c.meta);
        if (memo.cloudFp && fp === memo.cloudFp) return { ok: true, pulled: false, reason: 'unchanged' };
        const first = !memo.cloudFp;
        memo.cloudFp = fp;
        if (first) return { ok: true, pulled: false, reason: 'baseline' };
        const r2 = F.sys.save.importText(JSON.stringify(c));
        // 采纳后重置计数器基线为云档现值，保证之后的增量合并从新基底起算
        memo.baseline = { coin: c.wallet.coin, exp: c.wallet.exp, points: c.points.balance };
        return { ok: true, pulled: !!(r2 && r2.ok), reason: 'cloud-changed', msg: r2 && r2.msg };
      })
      .catch((e) => ({ ok: false, reason: String((e && e.message) || e) }));
  });
}
