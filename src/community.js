// 社区模块：每日签到 + 发帖攒经验（走真实 UI 表单提交，与机器人同一套登录态）
//
// 线上规则（来自站内源码）：
//   签到  POST /checkin   每日一次 +5 经验，连续满 7 天再 +5
//   发帖  POST /new       普通帖 +2 经验；「鸡舍」分类每天前 3 帖额外 +2（即 +4/帖）
//   服务端限流：发帖 3 帖 / 10 分钟
//
// 从 22/50 到「母鸡」的推荐节奏：每天 `levelup` 一次 = 签到 5 + 鸡舍 3 帖 12 ≈ +17/天，约 2 天达标。

import fs from 'node:fs';
import path from 'node:path';
import { openBrowser, joinUrl, onLoginPage, login, saveState, closeBrowser } from './browser.js';
import { info, warn } from './log.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CATEGORY = {
  jichang: { id: '6', label: '鸡场' },
  jishe: { id: '7', label: '鸡舍' },
  fulu: { id: '8', label: '福利交流' },
};

async function ensureSitePage(ctx, cfg, pathName) {
  const page = await ctx.newPage();
  const url = joinUrl(cfg.baseUrl, pathName);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: cfg.navTimeoutMs || 30000 });
  if (onLoginPage(page.url())) {
    await login(page, cfg);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: cfg.navTimeoutMs || 30000 });
  }
  if (onLoginPage(page.url())) throw new Error('登录后仍被弹回登录页：登录态可能过期，请先跑 node src/index.js login');
  return page;
}

async function flashText(page) {
  // jump() 把提示放进 ?msg=/?err=，页面渲染成 .flash
  const urlMsg = new URL(page.url()).searchParams;
  if (urlMsg.get('err')) return { err: urlMsg.get('err') };
  if (urlMsg.get('msg')) return { msg: urlMsg.get('msg') };
  const f = page.locator('.flash').first();
  if (await f.count()) return { msg: (await f.textContent().catch(() => ''))?.trim() || '' };
  return {};
}

/** 读签到页的状态条：连续/累计天数、积分、经验、今天是否已签 */
export async function readStatus(page, cfg) {
  await page.goto(joinUrl(cfg.baseUrl, '/checkin'), { waitUntil: 'domcontentloaded' });
  const stat = (await page.locator('.ck-stat').textContent().catch(() => '')) || '';
  const num = (label) => {
    const m = stat.match(new RegExp(label + '\\s*<strong>(\\d+)') ) || stat.match(new RegExp(label + '\\s*(\\d+)'));
    return m ? Number(m[1]) : null;
  };
  const done = await page.locator('button:disabled', { hasText: '今日已签到' }).count() > 0;
  return {
    streak: num('连续签到'),
    totalDays: num('累计'),
    points: num('积分'),
    exp: num('经验'),
    doneToday: done,
    stat: stat.replace(/\s+/g, ' ').trim(),
  };
}

/** 点真实签到按钮；已签到则跳过 */
export async function checkin(page, cfg) {
  await page.goto(joinUrl(cfg.baseUrl, '/checkin'), { waitUntil: 'domcontentloaded' });
  const form = page.locator('form[action="/checkin"]');
  if (!(await form.count())) {
    const done = await page.locator('button:disabled', { hasText: '今日已签到' }).count() > 0;
    return { ok: false, skipped: done ? '今日已签到' : '页面上没有签到按钮' };
  }
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}),
    form.locator('button').first().click(),
  ]);
  const flash = await flashText(page);
  const ok = /签到成功/.test(flash.msg || '') || !flash.err;
  return { ok, ...flash };
}

/** 发一帖；成功返回话题 id（从 /t/<id> 跳转解析） */
export async function postTopic(page, cfg, { title, content, category = 'jichang', tags = '', water = false }) {
  const cat = CATEGORY[category];
  if (!cat) throw new Error(`未知分类 ${category}（可选：jichang/jishe/fulu）`);
  await page.goto(joinUrl(cfg.baseUrl, '/new'), { waitUntil: 'domcontentloaded' });
  await page.fill('#title', title);
  await page.selectOption('#category_id', { label: cat.label });
  if (tags) await page.fill('#tags', tags);
  await page.fill('#content', content);
  if (water) await page.check('input[name="kind"]');
  await form(page).click();
  // 提交后三种去向：/t/<id> 成功、/new?err= 失败、原地没动。轮询等最终落点，避免 waitForNavigation 抢跑/超时
  const deadline = Date.now() + 20000;
  let finalUrl = page.url();
  while (Date.now() < deadline) {
    finalUrl = page.url();
    if (/\/t\/\d+/.test(finalUrl) || /[?&]err=/.test(finalUrl)) break;
    await sleep(400);
  }
  const m = finalUrl.match(/\/t\/(\d+)/);
  if (m) return { ok: true, topicId: Number(m[1]), url: finalUrl };
  const flash = await flashText(page);
  const reason = flash.err || flash.msg || '提交后未跳转到话题页';
  if (/太频繁/.test(reason)) return { ok: false, rateLimited: true, reason, url: finalUrl };
  return { ok: false, reason, url: finalUrl };
}

function form(page) {
  return page.locator('form[action="/new"] button[type="submit"]').first();
}

// ---------- 每日例行：levelup ----------

// 鸡舍「干货分享」内容池：可自行增删改，发帖时按天+序号轮换，避免重复帖
const TOPIC_POOL = [
  { title: (d) => `农场小技巧：体力不够用的那天，先浇最渴的地`, body: (d) =>
`今天体力又见底了，分享一个自己的取舍思路：

1. 先看天气预报，明天有雨就别急着浇；
2. 同一批地里优先浇快成熟的，保证明天能收；
3. 体力见底就少翻新地块，留一点应急。

大家还有什么省体力的路子？评论区交流下。` },
  { title: (d) => `${d} 打卡：签到别断，等级蹭蹭涨`, body: (d) =>
`${d}，坚持每天来签到。别小看每天 5 点经验，攒起来就是等级差距，连续满 7 天还有额外奖励。

你们连续签到多少天了？` },
  { title: (d) => `新地开荒经验谈：先攒钱还是先开地？`, body: () =>
`最近在纠结软币的用法：是先开新地块，还是买高级种子。

我的体感是前期先开地，地多了单位体力的产出才高；中后期再换高级种子冲收益。

你们是怎么排的？` },
  { title: (d) => `肥料使用心得：催熟什么时候用最划算`, body: () =>
`用了几天肥料，总结出一条：别用来救快枯的地，要用来压时间差——睡前催一波，早上起床正好收。

尤其是长周期作物，睡前一包肥等于白赚一晚上。

有更好的用法欢迎补充。` },
  { title: (d) => `bug 反馈 + 建议：农场和社区能不能再联动一点`, body: () =>
`农场玩了一阵，说几个小建议：

1. 收获时希望能一键卖/一键入库；
2. 帖子里直接插农场地块截图会更热闹；
3. 希望签到日历能显示「差几天满 7 天」。

 beta 阶段整体手感不错，继续加油。` },
  { title: (d) => `今天你的农场几级了？晒晒地块布局`, body: () =>
`如题，晒晒你的农场：现在多少级、开了几块地、种的什么。

我先来：主种快速作物保现金流，边角留两块地种长线的。

期待大家的布局～` },
  { title: (d) => `给新手的农场入门三件事`, body: () =>
`最近看到有新人进农场，总结最优先做的三件事：

1. **把空地全种上**——闲置地块是最大的浪费；
2. **每天签到**——白给的经验和积分；
3. **草和虫当天清**——拖一晚就影响收成。

就这么多，祝大家早日丰收。` },
];

/**
 * 生成一篇不重复的帖子。
 * 关键约束：站内 modbot 会查「与该用户历史发布内容完全相同」的重复帖（无时间窗），
 * 所以标题和正文都必须保证全局唯一——用「内容池按天+帖序轮换 + 日期落款」实现。
 */
export function nextTopic(index = 0, d = new Date()) {
  const day = Math.floor(d.getTime() / 86400000);
  const slot = (day + index) % TOPIC_POOL.length;
  const dateLabel = `${d.getMonth() + 1}月${d.getDate()}日`;
  const t = TOPIC_POOL[slot];
  return {
    title: t.title(dateLabel),
    content: t.body(dateLabel) + `\n\n（${dateLabel} · 第 ${index + 1} 篇 · 自动分享）`,
    category: 'jishe',
    tags: '农场,经验分享',
  };
}

/**
 * 每日例行：签到 + 发帖攒经验
 * stateFile 记录「今天已发几帖」，避免重复跑超发。
 */
export async function levelup(cfg, { posts = 3, category = 'jishe', stateFile = 'logs/community.json', waitOnLimit = true } = {}) {
  const { browser, ctx, killPids } = await openCtx(cfg);
  const page = await ensureSitePage(ctx, cfg, '/checkin');
  const today = new Date().toISOString().slice(0, 10);
  const st = readJson(stateFile, {});
  if (st.day !== today) { st.day = today; st.posts = 0; }

  const before = await readStatus(page, cfg);
  info('当前状态', { 积分: before.points, 经验: before.exp, 连续签到: before.streak, 今日已签: before.doneToday });

  const result = { before: before.exp, gained: 0, checkin: null, posts: [] };

  if (!before.doneToday) {
    result.checkin = await checkin(page, cfg);
    info('签到', result.checkin);
  } else {
    result.checkin = { ok: false, skipped: '今日已签到' };
  }

  let posted = 0;
  for (let i = st.posts; i < posts; i++) {
    if (posted >= 3) { warn('本轮已发 3 帖，触发服务端限流保护（3 帖/10 分钟），先停；10 分钟后可再跑一次'); break; }
    const t = nextTopic(i);
    let r = await postTopic(page, cfg, { ...t, category });
    // 撞服务端限流：等 10 分钟窗口过了再试一次（发帖桶 3 帖/600000ms）
    if (r.rateLimited && waitOnLimit) {
      warn('触发服务端限流，10 分钟后自动重试剩余帖子');
      await sleep(10 * 60_000 + 30_000);
      r = await postTopic(page, cfg, { ...t, category });
    }
    result.posts.push({ title: t.title, ...r });
    if (r.ok) { posted++; st.posts = i + 1; writeJson(stateFile, st); info('发帖成功', { id: r.topicId, title: t.title }); }
    else { warn('发帖失败', { reason: r.reason, url: r.url }); break; }
    await sleep(3000 + Math.random() * 3000);
  }

  const after = await readStatus(page, cfg);
  result.after = after.exp;
  result.gained = (after.exp ?? 0) - (before.exp ?? 0);
  info('本轮结束', { 经验: `${before.exp} → ${after.exp}`, 增长: result.gained, 今日已发帖: st.posts });
  await saveState(ctx, cfg.storageState || 'auth/state.json');
  await closeBrowser(browser, killPids);
  return result;
}

async function openCtx(cfg) {
  return openBrowser(cfg);
}

function readJson(p, dflt) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return dflt; }
}
function writeJson(p, v) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(v, null, 2));
}
