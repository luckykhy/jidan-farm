import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, remember, createMemory } from '../src/rules.js';

const plot = (o = {}) => ({ id: 'p1', crop: 'wheat', stage: 'growing', moisture: 70, weeds: 0, pests: 0, ready: false, ...o });
const state = (o = {}) => ({
  nowMs: 1_000_000, resources: { coins: 500, energy: 200 }, level: 10,
  seedValue: { wheat: 16, corn: 17 }, plots: [plot()],
  inventory: { seeds: { wheat: 3 } }, shop: [], daily: {}, ...o,
});
const types = (a) => a.map((x) => x.type);

test('未解锁地块默认不动，开了 unlockPlots 才开垦', () => {
  const s = state({ plots: [plot({ stage: 'locked', crop: null, moisture: 0 })] });
  assert.deepEqual(types(decide(s)), []);
  assert.deepEqual(types(decide(s, { unlockPlots: true })), ['unlock']);
});

test('成熟扎堆时一键收全部（默认关闭，保持逐块收）', () => {
  const ripe = Array.from({ length: 5 }, (_, i) => plot({ id: 'p' + i, stage: 'mature' }));
  const s = state({ plots: ripe });
  assert.equal(types(decide(s)).filter((t) => t === 'harvest').length, 5);
  const a = decide(s, { harvestAll: true, harvestAllMin: 3 });
  assert.deepEqual(types(a), ['harvestAll']);
  assert.equal(a[0].count, 5);
});

test('体力不足时按预算裁掉耗体动作，免费动作保留', () => {
  const dry = Array.from({ length: 6 }, (_, i) => plot({ id: 'p' + i, moisture: 20 }));
  // 预留语义：体力只能花到「预留线」。体力 8、预留 5 → 可以浇 3 次
  const s = state({ plots: dry, resources: { coins: 500, energy: 8 } });
  const a = decide(s, { energyReserve: 5 });
  assert.equal(a.length, 3, '8 - 预留 5 = 3 次浇水');
  // 体力已低于预留线：完全不浇，但免费动作照做
  const low = state({
    plots: [...dry.slice(0, 4), plot({ id: 'ripe1', stage: 'mature' })],
    resources: { coins: 500, energy: 3 },
  });
  const b = decide(low, { energyReserve: 5 });
  assert.ok(b.some((x) => x.type === 'harvest'), '收获免费，体力见底也要收');
  assert.equal(b.filter((x) => (x.type === 'water')).length, 0, '低于预留线不再浇');
});

test('每茬浇水次数到顶就不再浇（线上上限 10）', () => {
  const s = state({ plots: [plot({ moisture: 5, waterCount: 10 })] });
  assert.deepEqual(types(decide(s, { maxWaterPerCycle: 10 })), [], '到顶应放弃浇水');
  assert.equal(types(decide(s)).length, 1, '不设上限时仍会浇');
});

test('买种子受等级门槛限制', () => {
  const shop = [
    { name: '小麦', key: 'wheat', kind: 'seed', price: 4, stock: 99, level: 1 },
    { name: '宝石莓', key: 'gemberry', kind: 'seed', price: 900, stock: 99, level: 36 },
  ];
  const s = state({
    level: 3, seedValue: { wheat: 16, gemberry: 999 }, shop,
    plots: [plot({ id: 'a', stage: 'empty', crop: null }), plot({ id: 'b', stage: 'empty', crop: null }), plot({ id: 'c', stage: 'empty', crop: null })],
    inventory: { seeds: {} },
  });
  const buy = decide(s).find((x) => x.type === 'buySeeds');
  assert.equal(buy.seed, 'wheat', '等级不够的高收益作物不能买');
});

test('可领任务会产出 claimQuest', () => {
  const a = decide(state({ quests: { claimable: ['q1', 'q2'] } }));
  assert.deepEqual(types(a).filter((t) => t === 'claimQuest').sort(), ['claimQuest', 'claimQuest']);
  assert.deepEqual(a.filter((x) => x.questId).map((x) => x.questId).sort(), ['q1', 'q2']);
});

test('冷却记忆对 harvestAll 生效', () => {
  const mem = createMemory();
  const ripe = Array.from({ length: 4 }, (_, i) => plot({ id: 'p' + i, stage: 'mature' }));
  const s = state({ plots: ripe });
  assert.equal(decide(s, { harvestAll: true }, mem).length, 1);
  remember(mem, { type: 'harvestAll', count: 4 }, s.nowMs);
  assert.equal(decide({ ...s, nowMs: s.nowMs + 5_000 }, { harvestAll: true }, mem).length, 0);
});
