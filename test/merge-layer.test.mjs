'use strict';
// 仿真验证：增量合并层的核心算法（与 panel.js / live.js 页面内逻辑同构）
// 场景：首查记基线 / 机器人增量叠加在用户改动上 / 云档被第三方移动 / forceAbs

import assert from 'node:assert/strict';

const COUNTERS = ['coin', 'exp', 'points'];
const cVal = (s, k) => (k === 'points' ? s.points.balance : s.wallet[k]);
const cSet = (s, k, v) => { if (k === 'points') s.points.balance = v; else s.wallet[k] = v; };
const baseOf = (x) => { const b = {}; for (const k of COUNTERS) b[k] = cVal(x, k); return b; };

function makeHarness(initialCloud) {
  let cloudState = initialCloud;
  const memo = { cloudFp: '', baseline: null, forceAbs: false };
  async function fetchCloud() { return cloudState; }
  async function mergeCounters(s) {
    if (memo.forceAbs) { memo.forceAbs = false; memo.baseline = baseOf(s); return 'absolute'; }
    const cloud = await fetchCloud();
    if (!cloud) { memo.baseline = baseOf(s); return 'skip'; }
    if (!memo.baseline) { memo.baseline = baseOf(s); return 'clean'; } // 首次基线=内存
    let merged = false;
    for (const k of COUNTERS) {
      const delta = cVal(s, k) - memo.baseline[k];
      // 无条件写入：内存 = 云现值 + 我的增量（与 panel.js / live.js 同构）
      cSet(s, k, cVal(cloud, k) + delta);
      if (delta !== 0) merged = true;
    }
    memo.baseline = baseOf(s);
    return merged ? 'merged' : 'clean';
  }
  return { memo, mergeCounters, setCloud: (c) => { cloudState = c; }, cloud: () => cloudState };
}

const mkState = (coin, exp, points) => ({ wallet: { coin, exp }, points: { balance: points } });

(async () => {
  // 场景 1：首查只记基线，不改数值
  {
    const h = makeHarness(mkState(1000, 100, 5));
    const mem = mkState(1000, 100, 5);
    assert.equal(await h.mergeCounters(mem), 'clean');
    assert.equal(mem.wallet.coin, 1000);
    assert.deepEqual(h.memo.baseline, { coin: 1000, exp: 100, points: 5 });
  }

  // 场景 2（核心）：用户改了积分（基线之上），机器人再挣 +500 软币 → 合并后两边都在
  {
    const h = makeHarness(mkState(1000, 100, 5));
    const mem = mkState(1000, 100, 5);
    await h.mergeCounters(mem);            // 机器人记录基线
    // 用户在浏览器里把积分 5 → 99.99，并上传（云档变为含用户改动的状态）
    h.setCloud(mkState(1000, 100, 99.99));
    // 机器人干活挣了 +500 软币、+20 经验（内存态变化）
    mem.wallet.coin += 500; mem.wallet.exp += 20;
    assert.equal(await h.mergeCounters(mem), 'merged');
    assert.equal(mem.wallet.coin, 1500);      // 云(1000) + 机器人增量(500)
    assert.equal(mem.wallet.exp, 120);        // 云(100) + 20
    assert.equal(mem.points.balance, 99.99);  // 云(99.99) + 0 → 用户的修改原样保留
    // 机器人上传后，云档含用户改动 + 机器人收益
    h.setCloud(mkState(mem.wallet.coin, mem.wallet.exp, mem.points.balance));
    assert.equal(await h.mergeCounters(mem), 'clean'); // 无新增量
  }

  // 场景 3：反向——机器人推完后，用户窗口的内存基线落后于云（云被机器人推进了）
  {
    const h = makeHarness(mkState(1500, 120, 99.99)); // 云已被机器人推进
    const userMem = mkState(1000, 100, 5);            // 用户窗口内存还是老的
    await h.mergeCounters(userMem);                   // 首查记基线（=云现值）
    // 用户在游戏里花掉 300 软币买种子
    userMem.wallet.coin -= 300;
    assert.equal(await h.mergeCounters(userMem), 'merged');
    assert.equal(userMem.wallet.coin, 1200);          // 云(1500) + (-300)
    assert.equal(userMem.points.balance, 99.99);      // 云端现值 + 0 → 机器人的收益不丢
  }

  // 场景 4：双向同时变化（机器人 +500 且用户把积分设为 100，各自推送路径）
  {
    const h = makeHarness(mkState(1000, 100, 27.65));
    // 机器人：基线记录 → 挣 500 → 合并推送（云 → 1500）
    const botMem = mkState(1000, 100, 27.65);
    await h.mergeCounters(botMem);
    botMem.wallet.coin += 500;
    await h.mergeCounters(botMem);
    h.setCloud(mkState(botMem.wallet.coin, botMem.exp, botMem.points.balance));
    // 用户窗口：面板启动即记基线（此时内存=云=1000/100/27.65），之后用户才把积分设为 100
    const h2 = makeHarness(h.cloud());
    const userMem = mkState(1000, 100, 27.65);
    assert.equal(await h2.mergeCounters(userMem), 'clean'); // 启动基线=内存
    userMem.points.balance = 100;                            // 用户设值（意图=+72.35 增量）
    assert.equal(await h2.mergeCounters(userMem), 'merged');
    assert.equal(userMem.wallet.coin, 1500);   // 云(1500) + 0 → 机器人收益保留
    assert.equal(userMem.points.balance, 100); // 云(27.65) + (100-27.65) = 100 ✓
  }

  // 场景 5：forceAbs（导入/清档）按绝对值推，不做增量
  {
    const h = makeHarness(mkState(1000, 100, 5));
    const mem = mkState(8888, 0, 0); // 导入的存档
    await h.mergeCounters(mem);      // 首查记基线
    h.memo.forceAbs = true;
    assert.equal(await h.mergeCounters(mem), 'absolute');
    assert.equal(mem.wallet.coin, 8888);   // 未被合并改写
    assert.deepEqual(h.memo.baseline, { coin: 8888, exp: 0, points: 0 });
  }

  // 场景 6：负增量（花钱）与其他人收益并存
  {
    const h = makeHarness(mkState(2000, 100, 5));
    const mem = mkState(2000, 100, 5);
    await h.mergeCounters(mem);
    h.setCloud(mkState(2100, 100, 5)); // 别的窗口挣了 +100
    mem.wallet.coin -= 600;            // 本窗口花 600
    await h.mergeCounters(mem);
    assert.equal(mem.wallet.coin, 1500); // 云(2100) + (-600)
  }

  console.log('merge-layer 仿真：6/6 场景全部通过');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
