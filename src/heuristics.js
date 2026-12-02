// 启发式绑定器：在真实农场页面上自动猜出 selectors.json 草稿，
// 省掉「对着 DOM 手抠几十个选择器」。猜不出来的写进 report.notes 让人补。
//
// 线索全部来自游戏自身文案（按钮文字、字段标签、class 名），
// 所以线上改版后重跑一次 inspect 就能重新出草稿。

export const PATTERNS = {
  action: {
    harvest: /收获|收割|收菜|采摘/,
    clear: /清理|铲除|移除/,
    water: /浇水|灌溉|补水/,
    weeder: /除草|拔草|锄草/,
    pesticide: /除虫|杀虫|捉虫|驱虫/,
    sow: /播种|下种|种植/,
    sellSeeds: /卖|出售|回收/,
    buySeeds: /买|购买|购入/,
    claimDaily: /签到|打卡|每日领取/,
  },
  page: { coins: /金币|铜币|银贝|coin/i, water: /水壶|储水|水量|水滴|水/i, weather: /天气/i },
  field: { moisture: /水分|湿度|墒情/i, crop: /作物|品种|crop/i, progress: /进度|成熟度/i },
  marker: { weeds: /weed|草/, pests: /pest|虫/ },
};

export const IN_PAGE_BINDER = (P) => {
  const txt = (el) => (el.textContent || '').trim();
  const cls = (el) => (typeof el.className === 'string' && el.className.trim()
    ? '.' + el.className.trim().split(/\s+/).join('.') : null);
  const sel = (el) => (el && (el.id ? '#' + el.id : cls(el))) || null;
  const leaves = (root) => [...root.querySelectorAll('*')].filter((e) => e.children.length === 0);
  const notes = [];

  // ---- 1. 地块容器：同 class 出现 >=3 次、内部有按钮、按钮文字命中动作越多分越高
  const groups = new Map();
  for (const el of document.querySelectorAll('body *')) {
    const c = cls(el); if (!c) continue;
    const g = groups.get(c) || { count: 0, sample: el };
    g.count++; groups.set(c, g);
  }
  const scorePlot = (el) => {
    const texts = [...el.querySelectorAll('button')].map(txt);
    return Object.values(P.action).reduce((n, re) => n + (texts.some((t) => re.test(t)) ? 1 : 0), 0);
  };
  const plotCands = [...groups]
    .filter(([c, g]) => g.count >= 3 && g.sample.querySelector('button'))
    .map(([c, g]) => ({ root: c, count: g.count, sample: g.sample, score: scorePlot(g.sample) }))
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score || b.count - a.count);
  const plot = plotCands[0];
  if (!plot) notes.push('没找到地块容器：plots.root 与所有 plot 级动作需手填');

  // ---- 2. 动作按钮（地块内的按文字定位；卖/买在列表项里，签到在全页）
  const actions = {};
  const btnSel = (b) => (b.dataset.act ? `button[data-act="${b.dataset.act}"]`
    : b.dataset.action ? `button[data-action="${b.dataset.action}"]`
      : b.id ? `#${b.id}` : null);
  if (plot) {
    for (const [type, re] of Object.entries(P.action)) {
      if (['sellSeeds', 'buySeeds', 'claimDaily'].includes(type)) continue;
      const b = [...plot.sample.querySelectorAll('button')].find((el) => re.test(txt(el)));
      const s = b && btnSel(b);
      if (s) actions[type] = { scope: 'plot', sel: s };
      else if (b) notes.push(`动作 ${type} 的按钮没有 data-act/id，需要手填选择器`);
    }
    // 浇水类动作水/抢救共用一个按钮
    if (actions.water && !actions.rescueWater) actions.rescueWater = { ...actions.water };
  }
  const listRootOf = (re) => {
    const b = [...document.querySelectorAll('button')].find((el) => re.test(txt(el)));
    if (!b) return null;
    let el = b.parentElement;
    for (let d = 0; el && d < 5; d++, el = el.parentElement) {
      const c = cls(el);
      if (c && (groups.get(c)?.count || 0) >= 2 && el.querySelector('button')) return { root: c, sample: el, attr: [...el.attributes].map((a) => a.name).find((a) => /^data-/.test(a)) };
    }
    return null;
  };
  const seedList = listRootOf(P.action.sellSeeds);
  const shopList = listRootOf(P.action.buySeeds);
  const inList = (g, type, scope) => {
    if (!g) return;
    const b = [...g.sample.querySelectorAll('button')].find((el) => P.action[type].test(txt(el)));
    const s = b && btnSel(b);
    if (s) actions[type] = { scope, sel: s, qtyInput: g.sample.querySelector('input[type=number]') ? 'input[type=number]' : null };
  };
  inList(seedList, 'sellSeeds', 'seedItem');
  inList(shopList, 'buySeeds', 'shopItem');
  const daily = [...document.querySelectorAll('button')].find((el) => P.action.claimDaily.test(txt(el)));
  if (daily?.id) actions.claimDaily = { scope: 'page', sel: '#' + daily.id };

  // ---- 3. 地块内字段
  const fields = {};
  if (plot) {
    const labelled = (re) => leaves(plot.sample).find((e) => re.test(txt(e.parentElement || e)) && /\d/.test(txt(e)));
    const mo = labelled(P.field.moisture);
    if (mo) fields.moisture = { sel: sel(mo) || '.' + [...mo.classList][0], mode: 'text', parse: 'int' };
    else notes.push('moisture 没猜出来：机器人会跳过浇水');
    for (const [k, re] of Object.entries(P.marker)) {
      const m = [...plot.sample.querySelectorAll('*')].find((e) => re.test(cls(e) || '') && e.children.length === 0);
      if (m) fields[k] = { sel: cls(m), mode: 'count' };
    }
    const prog = [...plot.sample.querySelectorAll('[style*="width"]')].find((e) => e !== plot.sample);
    if (prog) fields.progress = { sel: sel(prog) || cls(prog.parentElement) + ' > *', mode: 'pctOfParent' };
    const crop = labelled(P.field.crop) || leaves(plot.sample).find((e) => txt(e) && !/\d/.test(txt(e)) && txt(e).length < 12);
    if (crop) fields.crop = { sel: sel(crop), mode: 'text' };
    const attrs = [...plot.sample.attributes].map((a) => a.name);
    const idAttr = attrs.find((a) => /plot|tile|land|cell|index|id/.test(a)) || attrs.find((a) => /^data-/.test(a));
    const stageAttr = attrs.find((a) => /stage|status|state/.test(a));
    if (idAttr) fields.id = { sel: null, mode: 'attr', attr: idAttr };
    else notes.push('地块没有可当 id 的属性：act 无法按地块定位，必须手填 plots.idAttr');
    if (stageAttr) fields.stage = { sel: null, mode: 'attr', attr: stageAttr };
    else notes.push('地块没有 stage 属性：改由按钮 disabled 判断成熟（需手填）');
  }

  // ---- 4. 页面级数值：数字元素 + 它前面紧邻的标签文字
  // 「金币 <b>60</b> · 水 <b>30</b>」这种标签与数字分离的排版很常见，
  // 所以不要求同一个元素里既有字又有数，而是回看前一个文本节点。
  const labelOf = (el) => {
    let n = el.previousSibling;
    while (n && n.nodeType === 3 && !n.textContent.trim()) n = n.previousSibling;
    if (n && n.nodeType === 3) return n.textContent.trim().slice(-14);
    if (n && n.nodeType === 1) return txt(n).slice(-14);
    return txt(el.parentElement || el).slice(0, 14);
  };
  const page = {};
  for (const [k, re] of Object.entries(P.page)) {
    // 天气的值是文字（晴/雨），不是数字，单独放宽
    const okValue = (t) => (k === 'weather' ? t.length > 0 && t.length <= 8 : /^\d[\d,]*$/.test(t));
    const hit = [...document.querySelectorAll('body *')].find((el) =>
      el.children.length === 0 && okValue(txt(el)) && re.test(labelOf(el)));
    if (hit) page[k] = { sel: sel(hit), mode: 'text', parse: k === 'weather' ? undefined : 'int' };
    else notes.push(`页面 ${k} 没找到`);
  }

  // ---- 5. 仓库 / 商店列表字段
  const listFields = (g) => {
    if (!g) return null;
    const named = leaves(g.sample).find((e) => txt(e) && e.closest('button') === null && txt(e).length < 16 && !/\d/.test(txt(e)));
    const byClass = (re) => [...g.sample.querySelectorAll('*')].find((e) => re.test(cls(e) || ''));
    // 同样用「紧邻标签」而不是父级整段文本，避免 价/数量 互相抢
    const byLabel = (re) => leaves(g.sample).find((e) => /^\d[\d,]*$/.test(txt(e)) && re.test(labelOf(e)));
    const qty = byClass(/qty|num|count/) || byLabel(/数量|持有|拥有/);
    const price = byClass(/price|价/) || byLabel(/价格|单价|售价|价/);
    const stock = byClass(/stock|库存/) || byLabel(/库存/);
    const value = byClass(/value|val/) || byLabel(/价值|回收价/);
    const f = (e) => (e ? { sel: sel(e), mode: 'text', parse: 'int' } : null);
    return {
      root: g.root, nameAttr: g.attr || 'data-name',
      fields: {
        name: named ? { sel: sel(named), mode: 'text' } : null,
        qty: f(qty), price: f(price), stock: f(stock), value: f(value),
      },
    };
  };
  const seeds = listFields(seedList);
  const shop = listFields(shopList);
  if (!seeds) notes.push('没找到种子仓库：sellSeeds/sow 会受限');
  if (!shop) notes.push('没找到商店：buySeeds 会跳过');

  const clean = (g) => (g ? { ...g, fields: Object.fromEntries(Object.entries(g.fields).filter(([, v]) => v)) } : null);
  const claimSel = actions.claimDaily?.sel;
  return {
    draft: {
      page,
      plots: plot ? { root: plot.root, idAttr: (fields.id && fields.id.attr) || 'data-plot', fields } : null,
      seeds: clean(seeds), shop: clean(shop),
      daily: claimSel ? { claimable: { sel: `${claimSel}:not([disabled])`, mode: 'exists' } } : {},
      actions,
    },
    report: {
      plotRoot: plot?.root || null, plotCount: plot?.count || 0,
      actionsFound: Object.keys(actions), notes,
      alternatives: plotCands.slice(1, 5).map((x) => ({ root: x.root, count: x.count, score: x.score })),
    },
  };
};
