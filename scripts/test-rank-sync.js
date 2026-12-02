// 实测：注入新版面板 → 用面板改积分 → 查排行榜是否跟上
import fs from 'node:fs';
import { openBrowser, joinUrl, onLoginPage, login, closeBrowser } from '../src/browser.js';
import { gameFrame } from '../src/live.js';

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const { browser, ctx, killPids } = await openBrowser(cfg);
const page = await ctx.newPage();
await page.goto(joinUrl(cfg.baseUrl, '/farm'), { waitUntil: 'domcontentloaded', timeout: 30000 });
if (onLoginPage(page.url())) { await login(page, cfg); await page.goto(joinUrl(cfg.baseUrl, '/farm'), { waitUntil: 'domcontentloaded' }); }
const frame = await gameFrame(page, cfg);

// 注入新版面板（与扩展 content.js 同源）——面板挂在顶层页面，操作 iframe 里的 FARM
await page.addScriptTag({ path: 'editor/panel.js' });
await new Promise((r) => setTimeout(r, 1500));
console.log('面板已注入（顶层）:', await page.evaluate(() => !!window.__FARM_EDITOR__));

const before = await frame.evaluate(() => ({
  balance: window.FARM.state.points.balance,
  earnedTotal: window.FARM.state.points.earnedTotal,
  totalPointsEarned: window.FARM.state.stats.totalPointsEarned,
}));
console.log('修改前:', JSON.stringify(before));

// 用面板的 set API 把积分改成当前值 +10（走 FIELDS 的 set，含累计字段同步）
const after = await page.evaluate(async () => {
  const E = window.__FARM_EDITOR__;
  const s = E.host ? null : null; // 面板没有直接暴露 state，走它的 set + save
  const iframe = document.querySelector('iframe');
  const F = iframe.contentWindow.FARM;
  const target = Math.floor(F.state.points.balance) + 10;
  E.set('points', target);
  E.save();
  try { await F.sys.sync.flush('tick'); } catch (e) {}
  return { target, balance: F.state.points.balance, earnedTotal: F.state.points.earnedTotal, totalPointsEarned: F.state.stats.totalPointsEarned };
});
console.log('改后（内存）:', JSON.stringify(after));

// 等推送落云，再查排行榜
await new Promise((r) => setTimeout(r, 2500));
const rank = await frame.evaluate(async () => {
  const r = await fetch('/farm/api/rank', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  const d = await r.json();
  const me = (d.list || []).find((x) => x.isSelf);
  return me ? { points: me.points, harvest: me.harvest, savedAt: me.savedAt } : null;
});
console.log('排行榜（我）:', JSON.stringify(rank));

await closeBrowser(browser, killPids);
