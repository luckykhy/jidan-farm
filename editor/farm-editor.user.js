// ==UserScript==
// @name         农场修改器（鸡蛋社区调试）
// @namespace    local-devtools
// @version      1.3
// @description  打开 /farm 自动弹出存档修改面板，仅用于自己游戏的本地调试
// @match        https://101.42.5.199:3012/farm
// @match        https://101.42.5.199:3012/farm/
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/* ============================================================
 * 农场物语 · 存档修改器（本地调试工具）
 *
 * 用法：
 *   0. 自动弹出：安装 editor/auto-extension/ 目录（Chrome/Edge/Quark 加载已解压扩展），
 *      或在 Tampermonkey 里装 farm-editor.user.js——打开 /farm 自动弹出面板；
 *   1. 控制台：在 /farm 页面按 F12，把本文件全部内容粘贴到 Console 回车；
 *   2. 书签：把 index.html 页面上的按钮拖到书签栏，在农场页点击即可；
 *   3. 常驻：把本文件放到服务器 farm-app/js/ 目录，并在
 *      farm-app/index.html 末尾加 <script src="js/panel.js"></script>。
 *
 * 已验证的游戏接口：
 *   FARM.state                       存档（内存态，游戏每 5s 自动写盘+上传）
 *   FARM.sys.save.save()             立即写 localStorage
 *   FARM.sys.save.exportText()       导出存档 JSON 文本
 *   FARM.sys.save.importText(text)   导入存档（自带校验/迁移/存盘/刷新UI）
 *   FARM.sys.save.reset()            清档重来
 *   FARM.sys.sync.markDirty()        标记脏档，游戏循环 12s 内自动上传服务器
 *   FARM.sys.sync.flush('exit')      立即上传（绕过节流）
 *   FARM.data.crops/items/fert.all() 道具目录（含 name/icon）
 * 地块 plot.state: empty / growing / ripe / locked
 * 注意：直接改 localStorage 会被游戏内存态覆盖，必须改 FARM.state！
 * ============================================================ */
(function () {
  'use strict';

  /* ---------- 幂等：重复运行则开关面板 ---------- */
  if (window.__FARM_EDITOR__) { window.__FARM_EDITOR__.toggle(); return; }

  /* ---------- 每次都重新解析游戏窗口（导入存档后 iframe 可能重载） ---------- */
  function gameWin() {
    if (window.FARM && window.FARM.state && window.FARM.sys) return window;
    var frames = document.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) {
      try {
        var w = frames[i].contentWindow;
        if (w && w.FARM && w.FARM.state && w.FARM.sys) return w;
      } catch (e) { /* 跨域忽略 */ }
    }
    return null;
  }
  function st() { var w = gameWin(); return w ? w.FARM.state : null; }

  /* 自动启动（扩展/脚本）时机可能早于游戏 iframe 就绪：轮询等待最多 30 秒 */
  if (!st()) {
    var _tries = 0;
    var _t = setInterval(function () {
      if (st()) { clearInterval(_t); build(); }
      else if (++_tries > 60) { clearInterval(_t); console.warn('[农场修改器] 未检测到游戏数据，已放弃自动启动'); }
    }, 500);
    return;
  }
  build();

  function build() {

  /* ==================== UI 骨架（Shadow DOM 隔离样式） ==================== */
  var host = document.createElement('div');
  host.id = 'farm-editor-host';
  host.style.cssText = 'position:fixed;z-index:2147483646;right:16px;top:64px;';
  document.documentElement.appendChild(host);
  var root = host.attachShadow({ mode: 'open' });

  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}',
    '.panel{width:324px;max-height:calc(100vh - 90px);display:flex;flex-direction:column;',
    '  background:rgba(17,24,39,.94);color:#e5e7eb;border:1px solid rgba(255,255,255,.14);',
    '  border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.45);overflow:hidden;font-size:13px}',
    '.head{display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:move;user-select:none;',
    '  background:linear-gradient(90deg,#92400e,#b45309);color:#fff;font-weight:600}',
    '.head .sp{flex:1}',
    '.head button{all:unset;cursor:pointer;width:22px;height:22px;line-height:22px;text-align:center;',
    '  border-radius:6px;background:rgba(255,255,255,.15);font-size:12px}',
    '.head button:hover{background:rgba(255,255,255,.3)}',
    '.body{overflow-y:auto;padding:10px 12px 12px}',
    '.body::-webkit-scrollbar{width:6px}.body::-webkit-scrollbar-thumb{background:#374151;border-radius:3px}',
    'h3{margin:12px 0 6px;font-size:11px;color:#9ca3af;letter-spacing:.08em;font-weight:600}',
    'h3:first-child{margin-top:0}',
    '.status{background:rgba(255,255,255,.05);border-radius:8px;padding:8px 10px;line-height:1.9;font-size:12px}',
    '.status b{color:#fbbf24;font-weight:600}',
    '.row{display:flex;align-items:center;gap:6px;margin:5px 0}',
    '.row label{flex:0 0 104px;color:#d1d5db;font-size:12px}',
    '.row input{flex:1;min-width:0;background:#0b1220;border:1px solid #374151;color:#f9fafb;',
    '  border-radius:7px;padding:5px 8px;font-size:13px;outline:none}',
    '.row input:focus{border-color:#f59e0b}',
    '.btn{all:unset;cursor:pointer;background:#374151;color:#f3f4f6;border-radius:8px;padding:6px 10px;',
    '  font-size:12px;text-align:center;transition:background .15s}',
    '.btn:hover{background:#4b5563}',
    '.btn.primary{background:#d97706;color:#fff;font-weight:600}',
    '.btn.primary:hover{background:#f59e0b}',
    '.btn.wide{display:block;width:100%;text-align:center;margin:5px 0}',
    '.grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}',
    '.bag{max-height:180px;overflow-y:auto;border:1px solid #374151;border-radius:8px;padding:6px}',
    '.bag::-webkit-scrollbar{width:6px}.bag::-webkit-scrollbar-thumb{background:#374151;border-radius:3px}',
    '.bag .row{margin:3px 0}',
    '.bag .row label{flex:0 0 128px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12px}',
    '.hint{color:#6b7280;font-size:11px;line-height:1.7;margin-top:4px}',
    'textarea{width:100%;height:90px;background:#0b1220;color:#d1d5db;border:1px solid #374151;',
    '  border-radius:8px;padding:6px;font-size:11px;font-family:Consolas,monospace;resize:vertical;outline:none}',
    'select{flex:1;min-width:0;background:#0b1220;border:1px solid #374151;color:#f9fafb;border-radius:7px;',
    '  padding:5px;font-size:12px;outline:none}',
    '.toast{position:fixed;left:50%;transform:translateX(-50%);bottom:34px;background:#111827;color:#f9fafb;',
    '  border:1px solid rgba(255,255,255,.2);padding:9px 16px;border-radius:10px;font-size:13px;',
    '  box-shadow:0 8px 24px rgba(0,0,0,.5);opacity:0;transition:opacity .25s;z-index:2147483647;max-width:70vw}',
    '.toast.on{opacity:1}',
    '.foot{padding:6px 12px;background:rgba(255,255,255,.04);color:#6b7280;font-size:10px;text-align:center}'
  ].join('');

  var style = document.createElement('style');
  style.textContent = CSS;
  root.appendChild(style);

  var el = function (tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  };

  var panel = el('div', 'panel');
  root.appendChild(panel);

  /* ---------- 头部 ---------- */
  var head = el('div', 'head', '🛠️ 农场修改器 <span class="sp"></span>');
  var btnMin = el('button', '', '—');
  var btnHide = el('button', '', '✕');
  head.appendChild(btnMin); head.appendChild(btnHide);
  panel.appendChild(head);

  var body = el('div', 'body');
  panel.appendChild(body);

  var foot = el('div', 'foot', '仅用于自己游戏的本地调试 · 农场修改器 v1.3（数值自动同步云端，改积分同步排行榜；设值即保存，不会被旧云档盖回）');
  panel.appendChild(foot);

  /* ---------- 状态条 ---------- */
  var statusBox = el('div', 'status');
  body.appendChild(statusBox);

  /* ---------- 数值修改 ---------- */
  body.appendChild(el('h3', '', '数值修改（改完点应用）'));
  var FIELDS = [
    { key: 'coin',      label: '🪙 软币',       get: function (s) { return s.wallet.coin; },           set: function (s, v) { s.wallet.coin = v; } },
    { key: 'exp',       label: '✨ 经验',       get: function (s) { return s.wallet.exp; },            set: function (s, v) { s.wallet.exp = v; } },
    { key: 'level',     label: '🎖 等级',       get: function (s) { return s.wallet.level; },          set: function (s, v) { s.wallet.level = v; } },
    { key: 'energy',    label: '⚡ 体力（当前）', get: function (s) { return s.wallet.energy.cur; },     set: function (s, v) { s.wallet.energy.cur = v; } },
    { key: 'energyMax', label: '⚡ 体力（上限）', get: function (s) { return s.wallet.energy.max; },     set: function (s, v) { s.wallet.energy.max = v; } },
    { key: 'points',    label: '💎 积分',       get: function (s) { return s.points.balance; },        set: function (s, v) {
        // 改多少就是多少：余额、累计积分（排行榜排序字段）、统计三处一起绝对设值，
        // 保证游戏内显示、排行榜、云档三方一致（服务端榜单读存档快照的累计字段）
        s.points.balance = v;
        s.points.earnedTotal = v;
        if (s.stats) s.stats.totalPointsEarned = v;
      }, step: '0.01' },
    { key: 'unlocked',  label: '🟫 已解锁地块',  get: function (s) { return s.farm.unlocked; },         set: function (s, v) { s.farm.unlocked = v; } }
  ];
  var inputs = {};
  FIELDS.forEach(function (f) {
    var row = el('div', 'row');
    var lab = el('label', '', f.label);
    var inp = document.createElement('input');
    inp.type = 'number';
    if (f.step) inp.step = f.step;
    inp.dataset.key = f.key;
    inputs[f.key] = inp;
    row.appendChild(lab); row.appendChild(inp);
    body.appendChild(row);
  });
  var hint = el('div', 'hint', '💡 应用 = 先拉云端基底 → 写入 → 立即上传 → 复读校验，被其他窗口覆盖时自动重放。积分只改游戏内记录；论坛真实积分以服务器为准。等级会在结算经验时被重算。');
  body.appendChild(hint);
  var btnApply = el('button', 'btn primary wide', '✅ 应用数值修改');
  body.appendChild(btnApply);

  /* ---------- 快捷操作 ---------- */
  body.appendChild(el('h3', '', '快捷操作（点击立即生效并存档）'));
  var grid = el('div', 'grid');
  body.appendChild(grid);
  var ACTIONS = [
    { label: '💰 软币 +10万', fn: function (s) { s.wallet.coin += 100000; } },
    { label: '⚡ 体力拉满',   fn: function (s) { s.wallet.energy.cur = s.wallet.energy.max; } },
    { label: '🟫 解锁全部地块', fn: function (s) {
        s.farm.unlocked = s.farm.rows * s.farm.cols;
        s.farm.plots.forEach(function (p) { if (p.state === 'locked') p.state = 'empty'; });
      } },
    { label: '💧 全部浇透',   fn: function (s) {
        s.farm.plots.forEach(function (p) {
          if (p.state === 'growing' || p.state === 'ripe') { p.moisture = 100; p.needsWater = 0; }
        });
      } },
    { label: '🧹 清草除虫',   fn: function (s) {
        s.farm.plots.forEach(function (p) { p.weed = false; p.pest = false; });
      } },
    { label: '🍅 全部催熟',   fn: function (s) {
        s.farm.plots.forEach(function (p) {
          if (p.state === 'growing') { p.state = 'ripe'; p.progress = 1; }
        });
      } }
  ];
  ACTIONS.forEach(function (a) {
    var b = el('button', 'btn', a.label);
    b.addEventListener('click', function () {
      var s = st();
      if (!s) return toast('游戏未就绪', false);
      a.fn(s);
      persist();
      pushAndCheckSoon(a.label);
      toast(a.label + ' ✓');
      refreshStatus(true);
    });
    grid.appendChild(b);
  });

  /* ---------- 背包编辑 ---------- */
  body.appendChild(el('h3', '', '🎒 背包编辑'));
  var bagBox = el('div', 'bag');
  body.appendChild(bagBox);
  var bagMeta = el('div', 'hint');
  body.appendChild(bagMeta);

  var addRow = el('div', 'row');
  var sel = document.createElement('select');
  var addQty = document.createElement('input');
  addQty.type = 'number'; addQty.value = '10'; addQty.style.flex = '0 0 64px';
  var btnAdd = el('button', 'btn', '➕');
  addRow.appendChild(sel); addRow.appendChild(addQty); addRow.appendChild(btnAdd);
  body.appendChild(addRow);
  var btnBag = el('button', 'btn wide', '💾 保存背包改动');
  body.appendChild(btnBag);

  /* ---------- 存档区 ---------- */
  body.appendChild(el('h3', '', '📦 存档'));
  var arch1 = el('div', 'grid');
  var btnExport = el('button', 'btn', '📤 导出 JSON');
  var btnImport = el('button', 'btn', '📥 导入 JSON');
  var btnReset = el('button', 'btn', '🗑 清档重来');
  var btnFlush = el('button', 'btn', '☁️ 立即上传云端');
  arch1.appendChild(btnExport); arch1.appendChild(btnImport);
  arch1.appendChild(btnFlush); arch1.appendChild(btnReset);
  body.appendChild(arch1);
  var ta = document.createElement('textarea');
  ta.placeholder = '导出的存档会出现在这里；导入时把整份存档 JSON 粘进来再点「导入」。';
  ta.style.display = 'none';
  body.appendChild(ta);
  var btnDoImport = el('button', 'btn primary wide', '📥 确认导入上面文本');
  btnDoImport.style.display = 'none';
  body.appendChild(btnDoImport);

  /* ==================== 逻辑 ==================== */

  function toast(msg, ok) {
    var t = el('div', 'toast', msg);
    if (ok === false) t.style.borderColor = '#ef4444';
    document.documentElement.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('on'); });
    setTimeout(function () { t.classList.remove('on'); setTimeout(function () { t.remove(); }, 300); }, 2200);
  }

  /** 写盘 + 标脏，游戏自己的循环会在 12s 内上传云端 */
  function persist() {
    var w = gameWin();
    if (!w) return;
    try { w.FARM.sys.save.save(); } catch (e) {}
    try { w.FARM.sys.sync.markDirty(); } catch (e) {}
  }

  /* ==================== 云端增量合并层（双向累加，不改服务器） ====================
   * 目标：修改器写的数值自动同步云端，且与挂机机器人**双向累加**——脚本改完，
   * 机器人的新收益叠在脚本改过的新结果上，反之亦然，谁都不回退谁。
   *
   * 机制（全部客户端侧；云档对服务器仍是不透明 blob）：
   *   1. 增量合并：任何推送前，取当前云档，把「内存值 − 我上次记录的云基线」的
   *      增量加到云端现值上。只合并三个计数器：软币/经验/积分
   *      （体力按时间双方都会推、等级由经验重算、地块/背包走采纳语义，均不合并）。
   *   2. 基线簿记：首次观察云档、importText 采纳、合并完成时，基线重置为该值——
   *      于是「我的增量」永远只包含我自己产生的变化。
   *   3. flush 补桩：包装游戏 sync.flush，让本窗口所有上传路径（游戏周期上传 /
   *      修改器推送 / 退出兜底）都先过一遍增量合并；iframe 重载后由轮询补桩。
   *   4. 写事务（应用数值）：先拉基底 → 设值 → 推送（合并层自动把绝对设值换算成
   *      「云现值 + 我的增量」）→ 复读校验 → 被顶则按增量在新基底上重放一次。 */

  var BUSY = false; // 事务进行中防重入

  function fpOf(meta) {
    meta = meta || {};
    return (meta.lastSavedAt || 0) + '@' + (meta.lastTickAt || 0);
  }

  function syncStatus() {
    var w = gameWin();
    try { return w.FARM.sys.sync.status(); } catch (e) { return null; }
  }

  async function fetchCloud() {
    var r = await fetch('/farm/api/state', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    var d = await r.json();
    if (!d || d.ok !== true) throw new Error('云档响应异常');
    return d.state || null; // null = 服务器没档
  }

  var COUNTERS = ['coin', 'exp', 'points']; // 参与增量合并的计数器（points → points.balance）

  function memoOf(w) {
    return (w.__farmEditorSync = w.__farmEditorSync || { cloudFp: '', baseline: null, forceAbs: false });
  }
  function counterVal(s, k) { return k === 'points' ? s.points.balance : s.wallet[k]; }
  function counterSet(s, k, v) { if (k === 'points') s.points.balance = v; else s.wallet[k] = v; }
  function baselineOf(x) {
    var b = {};
    COUNTERS.forEach(function (k) { b[k] = counterVal(x, k); });
    return b;
  }

  /**
   * 云档自上次记录的指纹后变了 → importText 采纳为新基底（并重置计数器基线）。
   * 返回 'adopted'（已采纳）/ 'same'（没变化或云档不比内存新）/ 'none'（服务器没档）/ 'error'。
   */
  async function adoptCloudIfChanged() {
    var w = gameWin();
    if (!w) return 'error';
    try {
      var cloud = await fetchCloud();
      if (!cloud || !cloud.meta) return 'none';
      var memo = memoOf(w);
      var fp = fpOf(cloud.meta);
      if (memo.cloudFp && fp === memo.cloudFp) return 'same'; // 上次看过之后没变
      memo.cloudFp = fp;
      if (!memo.baseline) memo.baseline = baselineOf(cloud); // 首次观察：只记基线
      var s = st();
      var memTs = Math.max((s.meta.lastTickAt || 0), (s.meta.lastSavedAt || 0));
      var cloudTs = Math.max((cloud.meta.lastTickAt || 0), (cloud.meta.lastSavedAt || 0));
      if (cloudTs > memTs) {
        var r = w.FARM.sys.save.importText(JSON.stringify(cloud));
        if (r && r.ok) { memo.baseline = baselineOf(cloud); return 'adopted'; }
        return 'error';
      }
      return 'same'; // 云档更旧（可能是别人的过期回写），不动内存
    } catch (e) { return 'error'; }
  }

  /**
   * 增量合并：内存 = 当前云档 + (内存 − 我的基线)。
   * 每次真实推送前调用（经 flush 补桩），保证上传的是「云端现值 + 我的增量」。
   * 返回 'merged'（有增量并入）/ 'clean'（无增量或首次只记基线）/ 'absolute'（导入/清档后按绝对值推）/ 'skip'。
   */
  async function mergeCounters() {
    var w = gameWin();
    if (!w) return 'skip';
    var stat = syncStatus();
    if (!stat || !stat.serverOn) return 'skip';
    var s = st();
    if (!s) return 'skip';
    var memo = memoOf(w);
    if (memo.forceAbs) { memo.forceAbs = false; memo.baseline = baselineOf(s); return 'absolute'; }
    var cloud = null;
    try { cloud = await fetchCloud(); } catch (e) { return 'skip'; } // 对账失败按原样推（退化旧行为）
    if (!cloud || !cloud.meta) { memo.baseline = baselineOf(s); return 'skip'; }
    // 首次基线取**内存**：窗口打开时云里已含双方此前经周期上传的内容，
    // 取内存才能让「我的增量」只量自己之后的动作；别人推进的部分由「内存=云+增量」吸收
    if (!memo.baseline) { memo.baseline = baselineOf(s); return 'clean'; }
    // 时间戳门卫：云档不比内存新 → 内存里是未落云的新改动（刚设值/刚推送），
    // 此时吸收旧云值会把新改动盖回去（实测竞态踩过），直接按内存现值推送
    var memTs = Math.max(s.meta.lastTickAt || 0, s.meta.lastSavedAt || 0);
    var cloudTs = Math.max(cloud.meta.lastTickAt || 0, cloud.meta.lastSavedAt || 0);
    if (cloudTs <= memTs) { memo.baseline = baselineOf(s); return 'as-is'; }
    var merged = false;
    COUNTERS.forEach(function (k) {
      var delta = counterVal(s, k) - memo.baseline[k];
      // 云档更新（别人写过）：吸收别人的新值 + 我们的增量
      counterSet(s, k, counterVal(cloud, k) + delta);
      if (delta !== 0) merged = true;
    });
    memo.baseline = baselineOf(s); // 合并后的值成为新基线
    return merged ? 'merged' : 'clean';
  }

  /** flush 补桩：本窗口所有上传路径（游戏周期/修改器/退出兜底）都先过增量合并。
   *  iframe 可能重载，用轻量轮询保证桩常在。 */
  function ensureFlushPatched() {
    var w = gameWin();
    if (!w) return;
    var sy = w.FARM.sys && w.FARM.sys.sync;
    if (!sy || sy.__editorMergePatched) return;
    sy.__editorMergePatched = true;
    var orig = sy.flush.bind(sy);
    sy.flush = function (reason) {
      return mergeCounters().then(function () { return orig(reason); }).then(function (r) {
        // 推送成功才把基线推进到内存现值；失败保留旧基线，下次合并按同增量重试，不丢改动
        var s2 = st();
        if (s2) memoOf(w).baseline = baselineOf(s2);
        return r;
      });
    };
  }

  /** 立即推送（绕过游戏 12s 节流）；推送前先增量合并。
   *  resolve 值 = 本次推送内容的指纹（lastSavedAt@lastTickAt），供复读校验比对。 */
  async function pushNow() {
    var w = gameWin();
    if (!w) return '';
    try { await mergeCounters(); } catch (e) { /* 合并失败按原样推 */ }
    var fp = '';
    try {
      var s = st();
      fp = s ? fpOf(s.meta) : '';
      w.FARM.sys.sync.markDirty();
      var p = w.FARM.sys.sync.flush('tick'); // flush 本身无节流；'tick' 不走 keepalive
      return p ? p.then(function () { return fp; }) : Promise.resolve(fp);
    } catch (e) { return fp; }
  }

  /**
   * 复读云档校验：head = 云档头是不是我的推送（指纹比对）；
   * ok = 我的改动已在云端成立（是头，或后来者已把我的值并入）。
   */
  async function verifyCloud(wants, myFp) {
    await new Promise(function (r) { setTimeout(r, 1600); });
    try {
      var cloud = await fetchCloud();
      if (!cloud) return { ok: true, head: true }; // 服务器没档（同步未启用）
      var head = !!myFp && fpOf(cloud.meta) === myFp;
      var allMatch = true;
      for (var i = 0; i < wants.length; i++) {
        if (Number(wants[i].f.get(cloud)) !== Number(wants[i].v)) { allMatch = false; break; }
      }
      return { ok: head || allMatch, head: head };
    } catch (e) { return { ok: true, head: true }; } // 校验请求自身失败不误报
  }

  /** 应用数值修改：完整写事务（拉基底 → 设值 → 合并推送 → 校验 → 被顶按增量重放一次） */
  async function applyTransaction() {
    if (BUSY) return toast('上一次同步还在进行，稍候', false);
    var s0 = st();
    if (!s0) return toast('游戏未就绪', false);
    var stat = syncStatus();
    if (!stat || !stat.serverOn) {
      // 单机模式（file:// 或未登录同步）：维持旧行为，只写本地
      FIELDS.forEach(function (f) {
        var raw = inputs[f.key].value;
        if (raw === '' || isNaN(Number(raw))) return;
        f.set(s0, f.step ? Number(raw) : Math.floor(Number(raw)));
      });
      persist();
      toast('单机模式：数值已应用（无云端同步）');
      refreshStatus(true);
      return;
    }
    var wants = [];
    FIELDS.forEach(function (f) {
      var raw = inputs[f.key].value;
      if (raw === '' || isNaN(Number(raw))) return;
      wants.push({ f: f, v: f.step ? Number(raw) : Math.floor(Number(raw)) });
    });
    if (!wants.length) return toast('没有要应用的数值', false);
    BUSY = true;
    try {
      // ① 先拉云端最新基底，避免盖掉其他窗口刚写的进度
      var a = await adoptCloudIfChanged();
      if (a === 'adopted') toast('已先拉取云端最新存档为基底');
      // ② 设值 + 合并推送（合并层把绝对设值换算成「云现值 + 我的增量」）
      var s = st();
      // 设值前把基线对齐到当前内存：本次增量 = 新值 − 当前值，
      // 与历史基线是否被失败推送/竞态弄脏无关，任何情况下应用都自洽
      memoOf(w).baseline = baselineOf(s);
      wants.forEach(function (wv) { wv.f.set(s, wv.v); });
      persist();
      var myFp = await pushNow();
      // ③ 复读校验；被顶 → 采纳新基底重放一次（合并层保住别人的增量）
      var v = await verifyCloud(wants, myFp);
      if (!v.ok) {
        toast('云档刚被其他窗口更新，正在按增量重放…', false);
        await adoptCloudIfChanged();
        var s2 = st();
        memoOf(w).baseline = baselineOf(s2);
        wants.forEach(function (wv) { wv.f.set(s2, wv.v); });
        persist();
        myFp = await pushNow();
        v = await verifyCloud(wants, myFp);
      }
      toast(v.ok ? '数值已应用并同步云端 ✓'
                 : '云端仍被其他窗口覆盖——请暂停挂机机器人/关闭多余农场标签页后重试', v.ok);
    } catch (e) {
      toast('同步云端失败：' + (e && e.message ? e.message : e), false);
    } finally {
      BUSY = false;
      refreshStatus(true);
    }
  }

  /** 快捷操作/背包（增量语义，不可重放）：推送 + 延迟校验，被顶只提醒不重放 */
  function pushAndCheckSoon(label) {
    if (!syncStatus() || !syncStatus().serverOn) return;
    pushNow().then(function (fp) {
      return new Promise(function (r) { setTimeout(r, 1800); }).then(function () {
        return fetchCloud().then(function (cloud) {
          if (cloud && fp && fpOf(cloud.meta) !== fp) {
            toast(label + ' 已生效，但云档头已易主——若数值不对请重按一次', false);
          }
        });
      });
    }).catch(function () { /* 不误报 */ });
  }

  /** 道具名/图标解析：seed_ 前缀 → 作物种子 */
  function defOf(id) {
    var w = gameWin();
    if (!w) return null;
    var d = w.FARM.data;
    try {
      if (id.indexOf('seed_') === 0) {
        var c = d.crops.get(id.slice(5));
        if (c) return { name: c.name + '种子', icon: c.icon || '🌱' };
      }
      return d.items.get(id) || d.fert.get(id) || d.crops.get(id) || null;
    } catch (e) { return null; }
  }
  function nameOf(id) {
    var d = defOf(id);
    return d ? (d.icon ? d.icon + ' ' + d.name : d.name) : id;
  }

  function buildItemOptions() {
    var w = gameWin();
    sel.innerHTML = '';
    var og = function (label) { var g = document.createElement('optgroup'); g.label = label; return g; };
    try {
      var d = w.FARM.data;
      var g1 = og('种子');
      d.crops.all().forEach(function (c) {
        var o = document.createElement('option');
        o.value = 'seed_' + c.id;
        o.textContent = (c.icon || '🌱') + ' ' + c.name + '种子';
        g1.appendChild(o);
      });
      var g2 = og('作物果实');
      d.crops.all().forEach(function (c) {
        var o = document.createElement('option');
        o.value = c.id;
        o.textContent = (c.icon || '') + ' ' + c.name;
        g2.appendChild(o);
      });
      var g3 = og('道具');
      d.items.all().forEach(function (it) {
        var o = document.createElement('option');
        o.value = it.id;
        o.textContent = (it.icon || '') + ' ' + it.name;
        g3.appendChild(o);
      });
      var g4 = og('肥料');
      d.fert.all().forEach(function (f) {
        var o = document.createElement('option');
        o.value = f.id;
        o.textContent = (f.icon || '') + ' ' + f.name;
        g4.appendChild(o);
      });
      [g1, g2, g3, g4].forEach(function (g) { sel.appendChild(g); });
    } catch (e) { /* 数据未就绪 */ }
  }

  function renderBag() {
    var s = st();
    if (!s) return;
    bagBox.innerHTML = '';
    var ids = Object.keys(s.bag.items || {});
    if (!ids.length) {
      bagBox.innerHTML = '<div class="hint">背包是空的</div>';
    }
    ids.forEach(function (id) {
      var row = el('div', 'row');
      var lab = el('label', '', nameOf(id));
      lab.title = id;
      var inp = document.createElement('input');
      inp.type = 'number';
      inp.value = s.bag.items[id];
      inp.dataset.id = id;
      row.appendChild(lab); row.appendChild(inp);
      bagBox.appendChild(row);
    });
    var used = 0;
    Object.keys(s.bag.items || {}).forEach(function (id) { if (s.bag.items[id] > 0) used++; });
    bagMeta.textContent = '仓库 ' + used + ' / ' + s.bag.cap + ' 格（每种物品占 1 格）';
  }

  /* ---------- 刷新状态 ---------- */
  var refreshStatus = function (alsoInputs) {
    var s = st();
    if (!s) return;
    var used = 0, planted = 0, ready = 0, locked = 0;
    (s.farm.plots || []).forEach(function (p) {
      if (p.state === 'locked') locked++;
      if (p.state === 'growing' || p.state === 'ripe') planted++;
      if (p.state === 'ripe') ready++;
    });
    Object.keys(s.bag.items || {}).forEach(function (id) { if (s.bag.items[id] > 0) used++; });
    statusBox.innerHTML =
      '等级 <b>Lv.' + s.wallet.level + '</b> · 软币 <b>' + s.wallet.coin + '</b> · 积分 <b>' + s.points.balance + '</b><br>' +
      '体力 <b>' + s.wallet.energy.cur + '/' + s.wallet.energy.max + '</b> · 地块 <b>' + s.farm.unlocked + '</b>' +
      '（种植 ' + planted + ' · 待收 ' + ready + ' · 锁 ' + locked + '）<br>' +
      '仓库 <b>' + used + '/' + s.bag.cap + '</b> 格';
    if (alsoInputs) {
      FIELDS.forEach(function (f) {
        var v = f.get(s);
        if (document.activeElement !== inputs[f.key]) inputs[f.key].value = v;
      });
    }
  };

  /* ---------- 事件绑定 ---------- */
  btnApply.addEventListener('click', function () {
    applyTransaction();
  });

  btnAdd.addEventListener('click', function () {
    var s = st();
    if (!s) return toast('游戏未就绪', false);
    var id = sel.value;
    var n = Math.floor(Number(addQty.value)) || 0;
    if (!id || n <= 0) return toast('请选择物品并填写数量', false);
    s.bag.items[id] = (s.bag.items[id] || 0) + n;
    persist();
    pushAndCheckSoon('背包');
    renderBag();
    toast('已添加 ' + nameOf(id) + ' ×' + n + ' ✓');
  });

  btnBag.addEventListener('click', function () {
    var s = st();
    if (!s) return toast('游戏未就绪', false);
    bagBox.querySelectorAll('input').forEach(function (inp) {
      var id = inp.dataset.id;
      var n = Math.floor(Number(inp.value));
      if (isNaN(n) || n <= 0) delete s.bag.items[id];
      else s.bag.items[id] = n;
    });
    persist();
    pushAndCheckSoon('背包');
    renderBag();
    toast('背包已保存 ✓');
  });

  btnExport.addEventListener('click', function () {
    var w = gameWin();
    var text = w.FARM.sys.save.exportText();
    ta.value = text;
    ta.style.display = '';
    btnDoImport.style.display = 'none';
    try {
      var blob = new Blob([text], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'farm_save_' + Date.now() + '.json';
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { /* 下载失败不影响复制 */ }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('已导出并复制到剪贴板 ✓'); },
                                             function () { toast('已导出到文本框 ✓'); });
    } else {
      ta.select();
      toast('已导出，请手动复制 ✓');
    }
  });

  btnImport.addEventListener('click', function () {
    ta.style.display = '';
    btnDoImport.style.display = '';
    ta.value = '';
    ta.focus();
    toast('粘贴整份存档 JSON 后点确认导入');
  });

  btnDoImport.addEventListener('click', function () {
    var w = gameWin();
    if (!w) return toast('游戏未就绪', false);
    var r = w.FARM.sys.save.importText(ta.value);
    toast(r && r.msg ? r.msg : '导入完成', r && r.ok);
    if (r && r.ok) {
      ta.style.display = 'none'; btnDoImport.style.display = 'none';
      // 导入是「以这份档为准」的绝对语义：下次推送跳过增量合并，按绝对值覆盖云端
      var m = memoOf(w);
      m.forceAbs = true;
      m.cloudFp = '';
      pushAndCheckSoon('导入存档');
    }
    refreshStatus(true);
    renderBag();
  });

  btnFlush.addEventListener('click', async function () {
    if (BUSY) return toast('上一次同步还在进行，稍候', false);
    var w = gameWin();
    if (!w) return toast('游戏未就绪', false);
    var stat = syncStatus();
    if (!stat || !stat.serverOn) return toast('单机模式：本地已保存（无云端同步）');
    BUSY = true;
    try {
      var myFp = await pushNow(); // 内部已做增量合并
      await new Promise(function (r) { setTimeout(r, 1600); });
      var cloud = await fetchCloud();
      var ok = !!cloud && !!myFp && fpOf(cloud.meta) === myFp;
      toast(ok ? '云端已是本机最新存档 ✓'
               : (cloud ? '云端刚被其他窗口更新——暂停其他农场窗口后重试' : '服务器没有云档'), ok);
    } catch (e) {
      toast('上传失败：' + (e && e.message ? e.message : e), false);
    } finally {
      BUSY = false;
    }
  });

  btnReset.addEventListener('click', function () {
    if (!confirm('确定要清档重来吗？云端存档也会被清空！')) return;
    if (!confirm('再次确认：这是不可恢复的操作，建议先「导出 JSON」备份。继续吗？')) return;
    var w = gameWin();
    if (!w) return;
    w.FARM.sys.save.reset();
    var m = memoOf(w);
    m.forceAbs = true;  // 清档是绝对语义：新档按绝对值覆盖云端
    m.cloudFp = '';
    pushAndCheckSoon('清档');
    refreshStatus(true);
    renderBag();
    toast('已清档重来');
  });

  btnMin.addEventListener('click', function () {
    body.style.display = body.style.display === 'none' ? '' : 'none';
    foot.style.display = body.style.display;
    btnMin.textContent = body.style.display === 'none' ? '＋' : '—';
  });
  btnHide.addEventListener('click', function () { host.style.display = 'none'; });

  /* ---------- 拖动 ---------- */
  (function () {
    var dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    head.addEventListener('pointerdown', function (e) {
      if (e.target.tagName === 'BUTTON') return;
      dragging = true;
      var r = host.getBoundingClientRect();
      ox = r.left; oy = r.top;
      sx = e.clientX; sy = e.clientY;
      host.style.right = 'auto';
      head.setPointerCapture(e.pointerId);
    });
    head.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      host.style.left = Math.max(0, Math.min(window.innerWidth - 60, ox + e.clientX - sx)) + 'px';
      host.style.top = Math.max(0, Math.min(window.innerHeight - 40, oy + e.clientY - sy)) + 'px';
    });
    head.addEventListener('pointerup', function () { dragging = false; });
  })();

  /* ---------- 轮询刷新（不覆盖正在输入的框） ---------- */
  setInterval(function () { refreshStatus(!isTyping()); }, 1000);
  function isTyping() {
    var ae = root.activeElement;
    return ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA');
  }

  /* ---------- 对外 API ---------- */
  window.__FARM_EDITOR__ = {
    host: host,
    toggle: function () { host.style.display = host.style.display === 'none' ? '' : 'none'; },
    open: function () { host.style.display = ''; },
    close: function () { host.style.display = 'none'; },
    refresh: function () { refreshStatus(true); renderBag(); },
    save: persist,
    /** 供测试/脚本调用：set('coin', 999)——走完整云同步事务（返回 promise） */
    set: async function (key, value) {
      var s = st();
      if (!s) return false;
      var f = FIELDS.filter(function (x) { return x.key === key; })[0];
      if (!f) return false;
      memoOf(gameWin()).baseline = baselineOf(s);
      f.set(s, value);
      persist();
      pushAndCheckSoon('set(' + key + ')');
      refreshStatus(true);
      return true;
    }
  };

  /* ---------- 启动 ---------- */
  ensureFlushPatched();
  setInterval(ensureFlushPatched, 2000);   // iframe 重载后自动补桩
  mergeCounters();                          // 启动即记录云基线（只记基线，不改数值）
  buildItemOptions();
  refreshStatus(true);
  renderBag();
  toast('农场修改器已就绪 🛠️（数值自动同步云端）');
  } // end build()
})();
