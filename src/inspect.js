// 页面采集器：在真实农场页面上跑一次，把 DOM 结构、按钮清单、存档形状、
// 存档接口调用全部导出到 capture/。有了它才能写 selectors.json。
//
//   node src/index.js inspect --minutes 2   ← 期间你手动点几下收菜/商店

import fs from 'node:fs';
import path from 'node:path';
import { openBrowser, ensureFarmPage } from './browser.js';
import { IN_PAGE_BINDER, PATTERNS } from './heuristics.js';
import { info, warn } from './log.js';

export async function inspect(cfg, minutes = 1) {
  const { browser, ctx } = await openBrowser(cfg);
  const page = await ensureFarmPage(ctx, cfg);
  const calls = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && !/\.(js|css|png|svg)/i.test(r.url())) {
      calls.push({ url: r.url(), method: r.method(), body: (r.postData() || '').slice(0, 4000) });
    }
  });
  page.on('response', async (r) => {
    const c = calls[calls.length - 1];
    if (c && c.url === r.url() && !c.status) { c.status = r.status(); try { c.response = (await r.text()).slice(0, 2000); } catch {} }
  });

  info('采集中，请在浏览器里手动玩几下（收菜/浇水/开商店/卖种子）', { minutes });
  await new Promise((r) => setTimeout(r, minutes * 60_000));

  const dump = await page.evaluate(() => {
    const attrs = (el) => Object.fromEntries([...el.attributes].map((a) => [a.name, a.value]));
    const brief = (el) => ({ tag: el.tagName.toLowerCase(), attrs: attrs(el), text: (el.textContent || '').trim().slice(0, 60) });
    const buttons = [...document.querySelectorAll('button, [role=button], a.btn, input[type=submit]')].map(brief);
    // 找出「重复出现、像地块」的容器：同一 class 下出现 3 次以上
    const counts = new Map();
    for (const el of document.querySelectorAll('body *')) {
      if (!el.className || typeof el.className !== 'string') continue;
      const cls = '.' + el.className.trim().split(/\s+/).join('.');
      counts.set(cls, (counts.get(cls) || 0) + 1);
    }
    const repeated = [...counts].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 25)
      .map(([cls, n]) => ({ selector: cls, count: n, sample: brief(document.querySelector(cls)) }));
    const gameRoots = [...document.querySelectorAll('main, #app, .farm, #farm, .game, [data-farm]')].map((el) => ({
      ...brief(el), childCount: el.children.length, html: el.outerHTML.slice(0, 30000),
    }));
    return {
      url: location.href, title: document.title, buttons, repeated, gameRoots,
      localStorage: Object.fromEntries(Object.entries(localStorage).map(([k, v]) => [k, v.slice(0, 20000)])),
      scripts: [...document.querySelectorAll('script[src]')].map((s) => s.src),
      styles: [...document.querySelectorAll('link[href]')].map((l) => l.href),
    };
  });

  const dir = cfg.captureDir || 'capture';
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `farm-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify({ cfg: { baseUrl: cfg.baseUrl, farmPath: cfg.farmPath }, dump, apiCalls: calls }, null, 2));

  // 自动出选择器草稿：能省掉手抠 DOM 的功夫
  const bound = await page.evaluate(IN_PAGE_BINDER, PATTERNS);
  const draftFile = path.join(dir, 'selectors.draft.json');
  fs.writeFileSync(draftFile, JSON.stringify(bound.draft, null, 2));
  fs.writeFileSync(path.join(dir, 'bind-report.json'), JSON.stringify(bound.report, null, 2));
  info('选择器草稿已生成', { draft: draftFile, plotRoot: bound.report.plotRoot, actions: bound.report.actionsFound.length });
  for (const n of bound.report.notes) warn('待人工确认: ' + n);

  info('采集完成', { file, buttons: dump.buttons.length, apiCalls: calls.length });
  await browser.close();
  return file;
}
