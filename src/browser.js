// 浏览器与会话：用本机已装的 Edge 驱动（playwright-core 不下载浏览器），
// 登录态存成 storageState 复用，避免反复打 /login 撞 10 次/10 分钟的限流。

import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 修改器面板源码（editor/panel.js），注入到机器人页面里：机器人 + 面板共用同一份 FARM.state
const PANEL_SRC = fileURLToPath(new URL('../editor/panel.js', import.meta.url));

/** 把修改器面板注入页面（面板自带幂等 boot，重复注入无副作用） */
export async function injectPanel(page) {
  if (!fs.existsSync(PANEL_SRC)) return false;
  try { await page.addScriptTag({ path: PANEL_SRC }); return true; }
  catch { return false; } // 页面正在跳转等场景，下一轮重注入
}

// 通过 CDP 找浏览器根进程 pid（毫秒级，比 WMI 快得多）。
// Edge 开了「启动增强」后 browser.close() 实测拖 30-60s，
// 关不掉就按 pid taskkill /T /F 强杀，一次性命令不被拖住。
async function browserRootPids(browser) {
  try {
    const cdp = await browser.newBrowserCDPSession();
    const r = await cdp.send('SystemInfo.getProcessInfo', {});
    return r.processInfo.filter((p) => p.type === 'browser').map((p) => p.id);
  } catch { return []; }
}

export async function openBrowser(cfg) {
  const browser = await chromium.launch({
    headless: cfg.headless !== false,
    channel: cfg.channel || (cfg.executablePath ? undefined : 'msedge'),
    executablePath: cfg.executablePath || undefined,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const stateFile = cfg.storageState || 'auth/state.json';
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true, // 站点是自签证书，必须放行
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    ...(fs.existsSync(stateFile) ? { storageState: stateFile } : {}),
  });
  const killPids = browserRootPids(browser); // promise：与后续任务工作并行，close 时才取结果
  return { browser, ctx, stateFile, killPids };
}

export async function saveState(ctx, stateFile) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  await ctx.storageState({ path: stateFile });
}

// browser.close() 在 channel 版 Edge 上实测会拖 30-60s（优雅退出等进程收尾）。
// 调用前数据均已落盘/同步，优雅关 1.5 秒没关掉就按 pid 强杀进程树。
// killPids 可以是 promise（openBrowser 里并行查询的结果）。
export async function closeBrowser(browser, killPids = []) {
  const pids = await Promise.resolve(killPids).catch(() => []);
  await Promise.race([
    browser.close().catch(() => {}),
    (async () => {
      await sleep(1500);
      for (const pid of pids) { try { execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' }); } catch { /* 已退出 */ } }
      // 杀掉后 close 一般很快返回；最多再等 2s
      await Promise.race([browser.close().catch(() => {}), sleep(2000)]);
    })(),
  ]);
}

export const onLoginPage = (url) => /\/login|\/register/.test(url);

/** 站点会弹「站务公告」等覆盖层，挡住按钮点击。自动化里先隐藏（只改 style，不动站点数据）。 */
export async function dismissOverlays(page) {
  await page.evaluate(() => {
    const sel = '#announceModal, .ann-overlay, .modal-overlay, .modal-mask, [class*="overlay"]';
    document.querySelectorAll(sel).forEach((el) => { el.style.display = 'none'; });
  }).catch(() => {});
}

export async function ensureFarmPage(ctx, cfg) {
  const page = await ctx.newPage();
  const url = joinUrl(cfg.baseUrl, cfg.farmPath || '/farm');
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: cfg.navTimeoutMs || 30000 });
  if (onLoginPage(page.url())) {
    await login(page, cfg);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: cfg.navTimeoutMs || 30000 });
  }
  if (onLoginPage(page.url())) throw new Error('登录后仍被弹回登录页：账号/密码或邀请码可能不对');
  await dismissOverlays(page);
  await saveState(ctx, cfg.storageState || 'auth/state.json');
  return page;
}

export async function login(page, cfg) {
  if (!cfg.credentials?.username || !cfg.credentials?.password) {
    throw new Error('config 里没填 credentials，且本地没有可用登录态');
  }
  if (!onLoginPage(page.url())) await page.goto(joinUrl(cfg.baseUrl, '/login'), { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);
  await page.fill('input[name="username"]', cfg.credentials.username);
  await page.fill('input[name="password"]', cfg.credentials.password);
  // 站点开了邀请码模式时才需要填；正常玩不碰注册流程
  const invite = page.locator('form[action="/login"] input[name="invite_code"]');
  if (cfg.credentials.invite_code && await invite.count()) await invite.fill(cfg.credentials.invite_code);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}),
    page.click('form[action="/login"] button[type="submit"], form[action="/login"] input[type="submit"]'),
  ]);
  if (onLoginPage(page.url())) {
    const err = await page.locator('.au-err, .flash, [data-flash]').first().textContent().catch(() => '');
    throw new Error(`登录失败${err ? '：' + err.trim() : ''}。注意 /login 限流 10 次/10 分钟，别反复重试`);
  }
}

export function joinUrl(base, p) {
  return new URL(p, base.endsWith('/') ? base : base + '/').href;
}
