// 专项验证：积分「改完能否保存」（针对 v1.2 的「改完被旧云档盖回」问题）
// 流程：读积分 → set(原值+0.01) → 等 6s 看是否被盖回 → 刷新页面看是否持久 → 改回原值并再验证
// 结束后积分恢复原值。
import fs from 'node:fs';
import { openBrowser, ensureFarmPage, saveState, closeBrowser, injectPanel } from '../src/browser.js';
import { gameFrame } from '../src/live.js';

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const log = (m, x) => console.log('• ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x)));

const readPoints = (frame) => frame.evaluate(() => {
  const s = window.FARM.state;
  return { points: s.points.balance, earned: s.points.earnedTotal, stat: s.stats && s.stats.totalPointsEarned };
});

const { browser, ctx, killPids } = await openBrowser(cfg);
try {
  let page = await ensureFarmPage(ctx, cfg);
  let frame = await gameFrame(page, cfg);
  await injectPanel(page);
  await page.waitForFunction(() => !!window.__FARM_EDITOR__, null, { timeout: 40000 });
  log('面板已就绪（v1.3 制品）');

  const before = await readPoints(frame);
  log('改动前积分', before);

  const target = Number((before.points + 0.01).toFixed(2));
  const ok = await page.evaluate((v) => window.__FARM_EDITOR__.set('points', v), target);
  log('set(points, ' + target + ')', { 返回: ok });

  await new Promise((r) => setTimeout(r, 6000));
  const afterSet = await readPoints(frame);
  log('6 秒后内存值（关键：不应被旧云档盖回）', afterSet);
  const kept = Math.abs(afterSet.points - target) < 1e-9;
  log(kept ? '✅ 未被盖回，改动保住了' : '❌ 被盖回/变了');

  // 刷新页面：持久化验证（从本地/云档重新读）
  await page.goto(page.url(), { waitUntil: 'domcontentloaded' });
  frame = await gameFrame(page, cfg);
  const afterReload = await readPoints(frame);
  log('刷新页面后积分', afterReload);
  const persisted = Math.abs(afterReload.points - target) < 1e-9;
  log(persisted ? '✅ 刷新后仍在（已落盘/上云）' : '❌ 刷新后丢失或被覆盖');

  // 改回原值
  await injectPanel(page);
  await page.waitForFunction(() => !!window.__FARM_EDITOR__, null, { timeout: 40000 });
  await page.evaluate((v) => window.__FARM_EDITOR__.set('points', v), before.points);
  await new Promise((r) => setTimeout(r, 6000));
  const back = await readPoints(frame);
  log('改回原值后', back);
  log(Math.abs(back.points - before.points) < 1e-9 ? '✅ 已恢复原值' : '⚠️ 未恢复，请手动核对');

  await saveState(ctx, cfg.storageState || 'auth/state.json');
  console.log('\n结论：' + (kept && persisted ? '积分改完可以保存 ✅' : '仍有问题 ❌'));
} finally {
  await closeBrowser(browser, killPids);
}
