// 一次性探测：摸清签到与发帖的页面结构、表单与接口
import { openBrowser, joinUrl, onLoginPage, login, saveState } from './browser.js';
import fs from 'node:fs';

const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const out = {};
const { browser, ctx } = await openBrowser(cfg);
const page = await ctx.newPage();

const reqs = [];
page.on('request', (r) => {
  try { reqs.push({ method: r.method(), url: r.url(), post: r.postData()?.slice(0, 500) || null }); } catch {}
});

async function grab(path, name) {
  const url = joinUrl(cfg.baseUrl, path);
  reqs.length = 0;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  if (onLoginPage(page.url())) { await login(page, cfg); await page.goto(url, { waitUntil: 'domcontentloaded' }); }
  await page.waitForTimeout(1500);
  out[name] = {
    finalUrl: page.url(),
    title: await page.title(),
    html: (await page.content()).slice(0, 60000),
    reqs: reqs.filter((r) => !/\.(css|js|png|jpg|svg|ico|woff2?|map)/.test(r.url)).map((r) => ({ m: r.method, u: r.url, post: r.post })),
  };
  console.log(`--- ${name}: ${page.url()} (title: ${out[name].title})`);
}

await grab('/', 'home');
await grab('/checkin', 'checkin');
await grab('/new', 'new');

fs.writeFileSync('capture/community-probe.json', JSON.stringify(out, null, 2), 'utf8');
console.log('saved capture/community-probe.json');
await saveState(ctx, cfg.storageState || 'auth/state.json');
await browser.close();
