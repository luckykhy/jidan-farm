#!/usr/bin/env node
// CLI：login / inspect / run
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser, ensureFarmPage, saveState, onLoginPage, login, joinUrl, closeBrowser, injectPanel } from './browser.js';
import { readState } from './state.js';
import { decide, remember, createMemory } from './rules.js';
import { act, betweenActions, sleep } from './act.js';
import { gameFrame, readLive, toRulesState, liveAct, flushSave, pullCloudIfChanged, disablePeriodicUpload, installCloudMerge } from './live.js';
import { inspect } from './inspect.js';
import { levelup, readStatus, checkin, postTopic } from './community.js';
import { info, warn, error as logErr } from './log.js';

const argv = process.argv.slice(2);
const cmd = argv[0] || 'run';
const flag = (n, d) => {
  const i = argv.indexOf('--' + n);
  return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : d;
};
const num = (n, d) => {
  const v = flag(n, d);
  const x = Number(v);
  return Number.isFinite(x) ? x : d;
};

function load(p) {
  if (!fs.existsSync(p)) throw new Error(`找不到 ${p}（可从 ${p.replace(/\.json$/, '.example.json')} 复制）`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

const cfgPath = flag('config', 'config.json');
const selPath = flag('selectors', 'selectors.json');

if (cmd === 'login') {
  const cfg = load(cfgPath);
  cfg.headless = false; // 看得见，方便手动过邮箱验证码
  const { browser, ctx, stateFile, killPids } = await openBrowser(cfg);
  const page = await ctx.newPage();
  await page.goto(joinUrl(cfg.baseUrl, '/login'), { waitUntil: 'domcontentloaded' });
  try {
    await login(page, cfg);
    info('已自动登录');
  } catch (e) {
    warn('自动登录没成，转人工：请在弹出的窗口里完成登录，最多等 5 分钟', { msg: String(e.message || e).slice(0, 120) });
  }
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline && onLoginPage(page.url())) await sleep(2000);
  if (onLoginPage(page.url())) throw new Error('超时仍未检测到登录成功');
  await saveState(ctx, stateFile);
  info('登录态已保存', { state: stateFile, url: page.url() });
  await sleep(800);
  await closeBrowser(browser, killPids);
} else if (cmd === 'inspect') {
  await inspect(load(cfgPath), num('minutes', 1));
} else if (cmd === 'status' || cmd === 'checkin' || cmd === 'post' || cmd === 'levelup') {
  await community(cmd);
} else if (cmd === 'run') {
  await run();
} else {
  console.log('用法: node src/index.js <run|live|inspect|login|status|checkin|post|levelup> [--once] [--dry] [--cycles n] [--config f] [--selectors f] [--minutes n]');
  console.log('社区: status 查积分经验 | checkin 签到 | post --title --content [--category jishe|jichang|fulu] [--tags a,b] | levelup 每日签到+发帖 [--posts 3]');
}

async function community(cmd) {
  const cfg = load(cfgPath);
  const { openBrowser } = await import('./browser.js');
  const { browser, ctx, killPids } = await openBrowser(cfg);
  try {
    if (cmd === 'status') {
      const page = await ctx.newPage();
      await gotoCommunity(page, cfg, '/checkin');
      const s = await readStatus(page, cfg);
      info('当前状态', s);
    } else if (cmd === 'checkin') {
      const page = await ctx.newPage();
      await gotoCommunity(page, cfg, '/checkin');
      const r = await checkin(page, cfg);
      info('签到结果', r);
    } else if (cmd === 'post') {
      const title = flag('title', '') + '';
      const content = flag('content', '') + '';
      if (!title || !content) throw new Error('post 需要 --title "..." --content "..."');
      const page = await ctx.newPage();
      await gotoCommunity(page, cfg, '/new');
      const r = await postTopic(page, cfg, {
        title, content,
        category: flag('category', 'jichang'),
        tags: flag('tags', ''),
      });
      info('发帖结果', r);
    } else if (cmd === 'levelup') {
      const r = await levelup(cfg, {
        posts: num('posts', 3),
        category: flag('category', 'jishe'),
        stateFile: flag('state', 'logs/community.json'),
        waitOnLimit: flag('no-wait', false) !== true,
      });
      info('levelup 结果', { 经验: `${r.before} → ${r.after}`, 增长: r.gained, 发帖: r.posts.filter((p) => p.ok).length });
    }
  } finally {
    await saveState(ctx, cfg.storageState || 'auth/state.json');
    await closeBrowser(browser, killPids);
  }
}

async function gotoCommunity(page, cfg, pathName) {
  await page.goto(joinUrl(cfg.baseUrl, pathName), { waitUntil: 'domcontentloaded', timeout: cfg.navTimeoutMs || 30000 });
  if (onLoginPage(page.url())) {
    await login(page, cfg);
    await page.goto(joinUrl(cfg.baseUrl, pathName), { waitUntil: 'domcontentloaded' });
  }
  if (onLoginPage(page.url())) throw new Error('登录后仍被弹回登录页：请先跑 node src/index.js login');
}

async function run() {
  const cfg = load(cfgPath);
  const live = flag('live', undefined) === true || cfg.driver === 'live';
  const dryRun = flag('dry', false) === true;
  const once = flag('once', false) === true;
  const maxCycles = once ? 1 : num('cycles', 0); // 0 = 一直跑
  const memory = createMemory();
  const { browser, ctx, killPids } = await openBrowser(cfg);
  let page = await ensureFarmPage(ctx, cfg);
  let frame = live ? await gameFrame(page, cfg) : null;
  if (live) {
    const off = await disablePeriodicUpload(frame);
    const merged = await installCloudMerge(frame);
    info('云同步策略：关闭周期上传 + 增量合并（推送=云现值+机器人增量）', {
      tickOff: !!(off && off.ok), mergeInit: merged && merged.init,
    });
  }
  const spec = live ? null : load(selPath);
  let fails = 0;
  // 桌面版合并模式：可见窗口 + 注入修改器面板（机器人与面板共用同一游戏会话）
  if (process.env.JIDAN_HEADLESS !== undefined) cfg.headless = process.env.JIDAN_HEADLESS !== '0';
  const withPanel = process.env.JIDAN_WITH_PANEL === '1';
  if (withPanel) {
    cfg.withPanel = true;
    const ok = await injectPanel(page);
    info('修改器面板已注入（机器人与面板共用同一份 FARM.state）', { ok });
  }
  info('机器人启动', {
    base: cfg.baseUrl, farm: cfg.farmPath, driver: live ? 'live(iframe)' : 'spec',
    mode: live ? (cfg.clickMode || 'click') : 'dom', dryRun, once, headless: cfg.headless !== false,
  });

  const stop = () => { info('收到退出信号，收尾保存登录态'); shutdown(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  async function shutdown() {
    try { if (live) await flushSave(frame); } catch {}
    try { await saveState(ctx, cfg.storageState || 'auth/state.json'); } catch {}
    try { await closeBrowser(browser, killPids); } catch {}
    process.exit(0);
  }

  do {
    try {
      if (onLoginPage(page.url())) { info('会话过期，重新登录'); page = await relogin(ctx, cfg); frame = live ? await gameFrame(page, cfg) : null; if (live) { await disablePeriodicUpload(frame); await installCloudMerge(frame); } if (cfg.withPanel) await injectPanel(page); }
      if (live && frame.isDetached()) { info('iframe 已刷新，重新附着'); frame = await gameFrame(page, cfg); await disablePeriodicUpload(frame); await installCloudMerge(frame); if (cfg.withPanel) await injectPanel(page); }

      let state;
      if (live) {
        if (!dryRun) {
          const pulled = await pullCloudIfChanged(frame);
          if (pulled && pulled.pulled) info('检测到云端存档更新，已采纳为新基底', { reason: pulled.reason });
        }
        state = toRulesState(await readLive(frame));
        info('扫描', {
          Lv: state.level, 软币: state.raw.coin, 体力: `${state.raw.energy.cur}/${state.raw.energy.max}`,
          地块: state.plots.length, 成熟: state.plots.filter((p) => p.ready).length,
          待浇: state.plots.filter((p) => p.moisture <= (cfg.rules?.moistureLow ?? 35) && p.stage === 'growing').length,
          草: state.plots.filter((p) => p.weeds > 0).length, 虫: state.plots.filter((p) => p.pests > 0).length,
          天气: state.raw.weather, 种子: Object.values(state.inventory.seeds).reduce((a, b) => a + b, 0),
        });
      } else {
        state = await readState(page, spec);
        info('扫描', {
          plots: state.plots.length, mature: state.plots.filter((p) => p.ready).length,
          coins: state.resources.coins, seeds: Object.values(state.inventory.seeds).reduce((a, b) => a + b, 0),
        });
      }

      const actions = decide(state, cfg.rules || {}, memory);
      memory.stats.cycles++;
      for (const a of actions) {
        if (a.type === 'sow' && state.cropNames) a.cropName = state.cropNames[a.seed];
        const r = live
          ? (dryRun ? { ok: true, dryRun: true } : await liveAct(frame, a, cfg.clickMode || 'click'))
          : await act(page, a, spec, { dryRun, pacing: cfg.pacing });
        if (r.ok) { remember(memory, a); info('动作 ' + a.type, { plot: a.plot, seed: a.seed, qty: a.qty, why: a.why, via: r.via, dryRun: !!r.dryRun, msg: r.msg }); }
        else warn('跳过 ' + a.type, { plot: a.plot, reason: r.skipped || r.msg });
        await betweenActions(cfg.pacing);
      }
      // 本批动作后的主动推送（周期上传已关，这里是机器人唯一的常规上传点）
      if (live && !dryRun && actions.length) {
        try { await flushSave(frame); info('本批动作已推送云端'); } catch (e) { warn('推送云端失败', { msg: String(e.message || e).slice(0, 120) }); }
      }
      fails = 0;
    } catch (e) {
      fails++;
      logErr('本轮失败', { fails, msg: String(e.message || e).slice(0, 200) });
      if (fails >= 3) {
        try { page = await relogin(ctx, cfg); frame = live ? await gameFrame(page, cfg) : null; if (live) { await disablePeriodicUpload(frame); await installCloudMerge(frame); } if (cfg.withPanel) await injectPanel(page); fails = 0; }
        catch (e2) { logErr('重登失败，60s 后重试', { msg: String(e2.message).slice(0, 160) }); await sleep(60_000); }
      }
    }
    if (maxCycles && memory.stats.cycles >= maxCycles) break;
    await sleep(num('interval', cfg.scanIntervalMs || 25000) + Math.random() * 5000);
  } while (true);

  info('收工', memory.stats);
  await shutdown();
}

async function relogin(ctx, cfg) {
  // 会话掉了就关掉所有旧标签重开一个：ensureFarmPage 会自动填表登录并回农场
  for (const p of ctx.pages()) await p.close().catch(() => {});
  return await ensureFarmPage(ctx, cfg);
}
