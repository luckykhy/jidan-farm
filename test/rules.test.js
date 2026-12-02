import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, remember, createMemory, DEFAULTS } from '../src/rules.js';

const plot = (o = {}) => ({ id: 'p1', crop: '白菜', stage: 'growing', moisture: 70, weeds: 0, pests: 0, ready: false, ...o });
const state = (o = {}) => ({
  nowMs: 1_000_000, resources: { coins: 500 }, seedValue: { 白菜: 12, 南瓜: 70 },
  plots: [plot()], inventory: { seeds: { 白菜: 3 } }, shop: [], daily: {}, ...o,
});
const types = (a) => a.map((x) => x.type);

test('成熟优先收获', () => {
  const a = decide(state({ plots: [plot({ stage: 'mature', moisture: 5, pests: 3 })] }));
  assert.deepEqual(types(a), ['harvest']);
});

test('危急缺水插队在除虫之前', () => {
  const a = decide(state({ plots: [plot({ moisture: DEFAULTS.moistureCritical - 1, pests: 2 })] }));
  assert.equal(a[0].type, 'rescueWater');
});

test('优先级：虫 > 草 > 水', () => {
  const a = decide(state({ plots: [plot({ pests: 1, weeds: 2, moisture: 20 })] }));
  assert.deepEqual(types(a), ['pesticide']);
  const b = decide(state({ plots: [plot({ weeds: 2, moisture: 20 })] }));
  assert.deepEqual(types(b), ['weeder']);
  const c = decide(state({ plots: [plot({ moisture: 20 })] }));
  assert.deepEqual(types(c), ['water']);
});

test('空地自动播种价值最高的种子', () => {
  const a = decide(state({ plots: [plot({ stage: 'empty', crop: null })], inventory: { seeds: { 白菜: 3, 南瓜: 1 } } }));
  assert.deepEqual(types(a), ['sow']);
  assert.equal(a[0].seed, '南瓜');
});

test('同一块地一轮只做一个动作', () => {
  const a = decide(state({ plots: [plot({ stage: 'mature', pests: 3, weeds: 3, moisture: 1 })] }));
  assert.equal(a.filter((x) => x.plot === 'p1').length, 1);
});

test('冷却：刚做过的动作不会被下一轮重复触发', () => {
  const mem = createMemory();
  const s = state({ plots: [plot({ moisture: 20 })] });
  assert.deepEqual(types(decide(s, {}, mem)), ['water']);
  remember(mem, { type: 'water', plot: 'p1' }, s.nowMs);
  assert.deepEqual(types(decide(s, {}, mem)), []);
  // 过了冷却窗口就恢复
  assert.deepEqual(types(decide({ ...s, nowMs: s.nowMs + 120_000 }, {}, mem)), ['water']);
});

test('maxActions 截断超人级爆发', () => {
  const plots = Array.from({ length: 40 }, (_, i) => plot({ id: 'p' + i, stage: 'mature' }));
  const a = decide(state({ plots }), { maxActions: 5 });
  assert.equal(a.length, 5);
});

test('枯死地块走清理', () => {
  assert.deepEqual(types(decide(state({ plots: [plot({ stage: 'withered' })] }))), ['clear']);
});

test('空地多于种子且有金币时买种子', () => {
  const a = decide(state({
    plots: [plot({ id: 'a', stage: 'empty', crop: null }), plot({ id: 'b', stage: 'empty', crop: null }), plot({ id: 'c', stage: 'empty', crop: null })],
    inventory: { seeds: {} },
    shop: [{ name: '南瓜种子', kind: 'seed', price: 30, stock: 20 }],
    seedValue: { 南瓜种子: 70 },
  }));
  const buy = a.find((x) => x.type === 'buySeeds');
  assert.ok(buy, '应产出买种子动作');
  assert.equal(buy.item, '南瓜种子');
});

test('种子盈余时卖种子', () => {
  const a = decide(state({ plots: [plot({ stage: 'mature' })], inventory: { seeds: { 白菜: 9 } } }));
  assert.ok(a.some((x) => x.type === 'sellSeeds' && x.seed === '白菜'));
});

test('每日可领取会顺手点', () => {
  assert.ok(types(decide(state({ daily: { claimable: true } }))).includes('claimDaily'));
});
