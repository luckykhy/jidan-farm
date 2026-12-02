// 实测：游戏内积分修改 → 推云 → 云档 → 刷新重读，定位数值在哪一环丢失
import fs from 'node:fs';
import { openBrowser, joinUrl, onLoginPage, login, closeBrowser } from '../src/browser.js';
import { gameFrame } from '../src/live.js';

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const { browser, ctx, killPids } = await openBrowser(cfg);
const page = await ctx.newPage();
await page.goto(joinUrl(cfg.baseUrl, '/farm'), { waitUntil: 'domcontentloaded', timeout: 30000 });
if (onLoginPage(page.url())) { await login(page, cfg); await page.goto(joinUrl(cfg.baseUrl, '/farm'), { waitUntil: 'domcontentloaded' }); }
const frame = await gameFrame(page, cfg);

const read = () => frame.evaluate(() => ({
  points: window.FARM.state.points.balance,
  exp: window.FARM.state.wallet.exp,
  coin: window.FARM.state.wallet.coin,
  sync: window.FARM.sys.sync.status ? window.FARM.sys.sync.status() : null,
}));

console.log('修改前（内存）:', JSON.stringify(await read()));

// 模拟面板「应用」：+100 积分 → 写盘 → 推送
const afterSet = await frame.evaluate(async () => {
  const F = window.FARM;
  F.state.points.balance += 100;
  F.sys.save.save();
  F.sys.sync.markDirty();
  try { await F.sys.sync.flush('tick'); } catch (e) { return 'flush失败:' + e.message; }
  return F.state.points.balance;
});
console.log('设值+推送后（内存）:', afterSet);

const cloud = await frame.evaluate(async () => {
  const r = await fetch('/farm/api/state', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  const d = await r.json();
  return d.state ? { points: d.state.points.balance, exp: d.state.wallet.exp, coin: d.state.wallet.coin } : null;
});
console.log('云档:', JSON.stringify(cloud));

await page.reload({ waitUntil: 'domcontentloaded' });
const frame2 = await gameFrame(page, cfg);
await new Promise((r) => setTimeout(r, 3000)); // 等云/本地取舍
console.log('刷新重读（内存）:', JSON.stringify(await frame2.evaluate(() => ({
  points: window.FARM.state.points.balance, exp: window.FARM.state.wallet.exp,
}))));

await closeBrowser(browser, killPids);
