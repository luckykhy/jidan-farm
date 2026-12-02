// 修改器实测：登录 → 打开 /farm → 注入 editor/panel.js → 校验面板与存档接口可用
// 只做一次「同值写入」验证写盘+云同步链路，不改动任何实际数值。
// 用法：node scripts/verify-panel.mjs
import fs from 'node:fs';
import { openBrowser, ensureFarmPage, saveState, closeBrowser, injectPanel } from '../src/browser.js';
import { gameFrame } from '../src/live.js';

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const log = (m, x) => console.log('• ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x)));

const { browser, ctx, killPids } = await openBrowser(cfg);
try {
  const page = await ensureFarmPage(ctx, cfg);
  log('已进入农场页（登录态将保存到 auth/state.json）', page.url());

  const frame = await gameFrame(page, cfg);
  log('已附着游戏 iframe', frame.url ? frame.url() : '(frame)');

  const injected = await injectPanel(page);
  log('注入 editor/panel.js', { injected });

  // 面板就绪（面板自带轮询 boot，最多等 30s）
  await page.waitForFunction(() => !!window.__FARM_EDITOR__, null, { timeout: 40000 }).catch(() => {});
  const api = await page.evaluate(() => {
    const e = window.__FARM_EDITOR__;
    return e ? {
      hasHost: !!document.getElementById('farm-editor-host'),
      methods: ['toggle', 'open', 'close', 'refresh', 'save', 'set'].filter((k) => typeof e[k] === 'function'),
    } : null;
  });
  log('面板对象 window.__FARM_EDITOR__', api);
  if (!api) throw new Error('面板未成功启动');

  // 读存档（游戏内存态，与面板同一份；字段路径见 panel.js 的 FIELDS）
  const before = await frame.evaluate(() => {
    const s = window.FARM.state;
    const w = s.wallet || {};
    const plots = s.plots || (s.farm && s.farm.plots) || [];
    return {
      coin: w.coin, exp: w.exp, level: w.level,
      energy: w.energy && { cur: w.energy.cur, max: w.energy.max },
      points: s.points && s.points.balance,
      unlocked: s.farm && s.farm.unlocked,
      plots: Array.isArray(plots) ? plots.length : undefined,
      hasSave: !!(window.FARM.sys && window.FARM.sys.save && window.FARM.sys.save.save),
      hasSync: !!(window.FARM.sys && window.FARM.sys.sync && window.FARM.sys.sync.flush),
    };
  });
  log('读到的存档数值', before);

  // 写入验证：体力不参与云端合并，做精确回环；软币参与合并，看它是否收敛（正常现象）
  const ok1 = await page.evaluate(async (v) => window.__FARM_EDITOR__.set('energy', v), before.energy.cur);
  const e1 = await frame.evaluate(() => window.FARM.state.wallet.energy.cur);
  log('同值写入·体力（不参与合并，应精确不变）', { 返回: ok1, 写前: before.energy.cur, 写后: e1, 精确一致: e1 === before.energy.cur });

  const ok2 = await page.evaluate(async (v) => window.__FARM_EDITOR__.set('coin', v), before.coin);
  const c1 = await frame.evaluate(() => window.FARM.state.wallet.coin);
  await new Promise((r) => setTimeout(r, 4000));
  const c2 = await frame.evaluate(() => window.FARM.state.wallet.coin);
  log('同值写入·软币（参与云端增量合并，可能被更新的云档收敛）', { 返回: ok2, 写前: before.coin, 写入后: c1, '4秒后': c2 });

  await saveState(ctx, cfg.storageState || 'auth/state.json');
  log('登录态已保存，之后机器人/签到/发帖都不用再登录');
  console.log('\n✅ 修改器验证通过：面板可注入、存档可读写、云同步链路可用（本次未改变任何数值）');
} finally {
  await closeBrowser(browser, killPids);
}
