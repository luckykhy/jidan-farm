// 状态读取器：把 selectors.json 里的「取值规格」带到页面里执行，
// 一次 evaluate 抓回整块农场状态，归一化成 rules.js 认识的形状。
// 换游戏版本时只改 selectors.json，这里不动。

const IN_PAGE = (spec) => {
  const q = (root, sel) => (sel == null ? root : root.querySelector(sel));
  const qa = (root, sel) => (sel == null ? [root] : [...root.querySelectorAll(sel)]);
  const num = (s) => {
    if (s == null) return NaN;
    const m = String(s).replace(/[,\s]/g, '').match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : NaN;
  };
  const read = (root, f) => {
    const el = q(root, f.sel);
    if (!el) return f.mode === 'count' ? 0 : null;
    switch (f.mode) {
      case 'attr': return el.getAttribute(f.attr);
      case 'count': return qa(root, f.sel).length;
      case 'exists': return true;
      case 'pctOfParent': {
        const p = el.parentElement;
        if (!p) return NaN;
        return Math.round((el.getBoundingClientRect().width / p.getBoundingClientRect().width) * 100);
      }
      case 'html': return el.innerHTML;
      default: {
        const t = (el.textContent || '').trim();
        if (f.parse === 'int') return Math.round(num(t));
        if (f.parse === 'float') return num(t);
        return t;
      }
    }
  };
  const list = (spec2) => {
    const roots = qa(document, spec2.root);
    return roots.map((r) => {
      const o = {};
      for (const [k, f] of Object.entries(spec2.fields || {})) o[k] = read(r, f);
      // 定位键：优先用容器自己的 data-* 属性值。显示文字常带后缀
      // （「南瓜」vs「南瓜种子」），拿文字去反查属性会定位不到按钮。
      const keyAttr = spec2.nameAttr || spec2.idAttr;
      if (keyAttr) o.key = r.getAttribute(keyAttr);
      return o;
    });
  };

  const out = { page: {}, plots: [], seeds: [], shop: [], daily: {}, buttons: {} };
  for (const [k, f] of Object.entries(spec.page || {})) out.page[k] = read(document, f);
  if (spec.plots) out.plots = list(spec.plots);
  if (spec.seeds) out.seeds = list(spec.seeds);
  if (spec.shop) out.shop = list(spec.shop);
  for (const [k, f] of Object.entries(spec.daily || {})) out.daily[k] = read(document, f) === true || read(document, f);
  // 哪些动作按钮真实存在（决定机器人能不能做某件事）
  for (const [k, a] of Object.entries(spec.actions || {})) {
    const sel = a.scope === 'page' ? a.sel : `${spec.plots?.root || ''} ${a.sel}`.trim();
    out.buttons[k] = qa(document, sel).length;
  }
  return out;
};

export async function readState(page, spec) {
  const raw = await page.evaluate(IN_PAGE, spec);
  const seeds = {};
  const seedValue = {};
  for (const s of raw.seeds) {
    const k = s.key || s.name;
    if (!k) continue;
    seeds[k] = s.qty ?? 0;
    if (s.value != null) seedValue[k] = s.value;
  }
  for (const i of raw.shop) {
    const k = i.key || i.name;
    if (k && i.value != null) seedValue[k] = i.value;
  }

  return {
    nowMs: Date.now(),
    weather: raw.page.weather || null,
    resources: { coins: num(raw.page.coins), water: num(raw.page.water) },
    plots: raw.plots.map((p) => ({
      id: p.id ?? p.key ?? p.crop ?? '',
      crop: p.crop || null,
      stage: normStage(p.stage, p.crop),
      moisture: clampNum(p.moisture),
      weeds: p.weeds ?? 0,
      pests: p.pests ?? 0,
      progress: p.progress ?? null,
      ready: p.ready === true || p.ready === 'true' || normStage(p.stage, p.crop) === 'mature',
    })),
    inventory: { seeds },
    shop: raw.shop.map((i) => ({
      name: i.name, key: i.key || i.name,
      kind: i.kind || (i.name && /种|seed/i.test(i.name) ? 'seed' : 'item'),
      price: num(i.price), stock: i.stock == null ? 1 : num(i.stock), maxPerOrder: i.max ?? null,
    })).filter((i) => i.name || i.key),
    seedValue,
    daily: { claimable: raw.daily.claimable === true },
    buttons: raw.buttons,
  };
}

function normStage(s, crop) {
  const v = String(s || '').toLowerCase();
  if (/mature|ready|成熟|可收/.test(v)) return 'mature';
  if (/wither|dead|枯/.test(v)) return 'withered';
  if (/empty|bare|空/.test(v) || (!v && !crop)) return 'empty';
  return 'growing';
}
const clampNum = (n) => (Number.isFinite(Number(n)) ? Math.max(0, Math.min(100, Number(n))) : 50);
function num(v) { const n = Number(String(v ?? '').replace(/[,\s]/g, '').match(/-?\d+(\.\d+)?/)?.[0]); return Number.isFinite(n) ? n : 0; }
