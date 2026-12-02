// 修补合并层：云档不比内存新时跳过吸收（timestamp 门卫），panel.js + live.js
const fs = require('fs');

// ---- panel.js ----
let p = fs.readFileSync('editor/panel.js', 'utf8');
const pOld = [
  '    var merged = false;',
  '    COUNTERS.forEach(function (k) {',
  '      var delta = counterVal(s, k) - memo.baseline[k];',
  '      // 无条件写入：内存 = 云现值 + 我的增量——增量为 0 的计数器也借此接收别人推的新值',
  '      counterSet(s, k, counterVal(cloud, k) + delta);',
  '      if (delta !== 0) merged = true;',
  '    });',
].join('\n');
const pNew = [
  '    // 时间戳门卫：云档不比内存新 → 内存里是未落云的新改动（刚设值/刚推送），',
  '    // 此时吸收旧云值会把新改动盖回去（实测竞态踩过），直接按内存现值推送',
  '    var memTs = Math.max(s.meta.lastTickAt || 0, s.meta.lastSavedAt || 0);',
  '    var cloudTs = Math.max(cloud.meta.lastTickAt || 0, cloud.meta.lastSavedAt || 0);',
  '    if (cloudTs <= memTs) { memo.baseline = baselineOf(s); return \'as-is\'; }',
  '    var merged = false;',
  '    COUNTERS.forEach(function (k) {',
  '      var delta = counterVal(s, k) - memo.baseline[k];',
  '      // 云档更新（别人写过）：吸收别人的新值 + 我们的增量',
  '      counterSet(s, k, counterVal(cloud, k) + delta);',
  '      if (delta !== 0) merged = true;',
  '    });',
].join('\n');
if (p.includes("if (cloudTs <= memTs)")) { console.log('panel.js 已修过'); }
else if (!p.includes(pOld)) { console.log('panel.js 锚点未命中'); process.exit(1); }
else { p = p.replace(pOld, pNew); fs.writeFileSync('editor/panel.js', p); console.log('panel.js patched'); }

// ---- live.js ----
let l = fs.readFileSync('src/live.js', 'utf8');
const lOld = [
  '      let merged = false;',
  "      for (const k of ['coin', 'exp', 'points']) {",
  '        const delta = cVal(s, k) - memo.baseline[k];',
  '        // 无条件写入：内存 = 云现值 + 我的增量——增量为 0 的计数器也借此接收别人推的新值',
  '        cSet(s, k, cVal(cloud, k) + delta);',
  '        if (delta !== 0) merged = true;',
  '      }',
].join('\n');
const lNew = [
  '      // 时间戳门卫：云档不比内存新时不吸收（内存有未落云的新改动），按内存现值推送；',
  '      // 别人的改动由每轮的 pullCloudIfChanged（指纹采纳）负责吸收',
  '      const memTs = Math.max(s.meta.lastTickAt || 0, s.meta.lastSavedAt || 0);',
  '      const cloudTs = Math.max(cloud.meta.lastTickAt || 0, cloud.meta.lastSavedAt || 0);',
  '      if (cloudTs <= memTs) { memo.baseline = baseOf(s); return "as-is"; }',
  '      let merged = false;',
  "      for (const k of ['coin', 'exp', 'points']) {",
  '        const delta = cVal(s, k) - memo.baseline[k];',
  '        cSet(s, k, cVal(cloud, k) + delta);',
  '        if (delta !== 0) merged = true;',
  '      }',
].join('\n');
if (l.includes('if (cloudTs <= memTs)')) { console.log('live.js 已修过'); }
else if (!l.includes(lOld)) { console.log('live.js 锚点未命中'); process.exit(1); }
else { l = l.replace(lOld, lNew); fs.writeFileSync('src/live.js', l); console.log('live.js patched'); }
