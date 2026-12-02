// 元凶追踪：监听 /farm/api/state 的 POST（看推送内容）+ balance setter 间谍（看内存改写栈）
import fs from 'node:fs';
import { openBrowser, joinUrl, onLoginPage, login, closeBrowser } from '../src/browser.js';
import { gameFrame } from '../src/live.js';

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const { browser, ctx, killPids } = await openBrowser(cfg);
const page = await ctx.newPage();
page.on('request', (r) => {
  if (r.method() === 'POST' && r.url().includes('/farm/api/state')) {
    let pts = '?';
    try { pts = JSON.parse(r.postData()).state.points.balance; } catch (e) {}
    console.log(`[POST @+${Math.round(performance.now())}ms] balance=${pts}`);
  }
});
page.on('console', (msg) => { if (msg.text().includes('REVERT')) console.log('[REVERT-TRACE]', msg.text().slice(0, 500)); });

await page.goto(joinUrl(cfg.baseUrl, '/farm'), { waitUntil: 'domcontentloaded', timeout: 30000 });
if (onLoginPage(page.url())) { await login(page, cfg); await page.goto(joinUrl(cfg.baseUrl, '/farm'), { waitUntil: 'domcontentloaded' }); }
const frame = await gameFrame(page, cfg);
await new Promise((r) => setTimeout(r, 2000));

await page.addScriptTag({ path: 'editor/panel.js' });
await new Promise((r) => setTimeout(r, 1500));

// 装间谍
await frame.evaluate(() => {
  const F = window.FARM;
  let b = F.state.points.balance;
  Object.defineProperty(F.state.points, 'balance', {
    get() { return b; },
    set(v) { if (v !== b) window.__lastRevert = { from: b, to: v, stack: new Error().stack }; b = v; },
    configurable: true,
  });
});

const after = await page.evaluate(async () => {
  const E = window.__FARM_EDITOR__;
  const F = document.querySelector('iframe').contentWindow.FARM;
  await E.set('points', 28);
  E.save();
  return F.state.points.balance;
});
console.log('set 后 balance:', after);

for (let i = 1; i <= 8; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const v = await frame.evaluate(() => ({ b: window.FARM.state.points.balance, rev: window.__lastRevert ? (window.__lastRevert.from + '->' + window.__lastRevert.to) : null }));
  console.log(`t+${i}s balance=${v.b} lastRevert=${v.rev || '-'}`);
}
// 抓一次改写栈
const trace = await frame.evaluate(() => window.__lastRevert ? window.__lastRevert.stack : null);
if (trace) console.log('STACK:\n' + trace.split('\n').slice(0, 8).join('\n'));

await closeBrowser(browser, killPids);
