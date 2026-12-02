// 计时定位：status 流程哪一步慢（尤其 browser.close 是否挂起）
import fs from 'node:fs';
import { openBrowser, joinUrl } from '../src/browser.js';

const t0 = Date.now();
const log = (m) => console.error(`${Date.now() - t0}ms ${m}`);

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const { browser, ctx } = await openBrowser(cfg);
log('浏览器已启动');

const page = await ctx.newPage();
await page.goto(joinUrl(cfg.baseUrl, '/checkin'), { waitUntil: 'domcontentloaded' });
log('已打开 /checkin');

const stat = await page.locator('.ck-stat').textContent();
log('读到状态条: ' + stat.replace(/\s+/g, ' ').slice(0, 60));

await ctx.storageState({ path: 'auth/state.json' });
log('登录态已保存');

await browser.close();
log('浏览器已关闭');
