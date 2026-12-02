// 修补 E.set：设值前基线对齐（与 applyTransaction 同语义）
const fs = require('fs');
let s = fs.readFileSync('editor/panel.js', 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
const OLD = ['      var f = FIELDS.filter(function (x) { return x.key === key; })[0];', '      if (!f) return false;', '      f.set(s, value);'].join(nl);
const NEW = ['      var f = FIELDS.filter(function (x) { return x.key === key; })[0];', '      if (!f) return false;', '      memoOf(gameWin()).baseline = baselineOf(s);', '      f.set(s, value);'].join(nl);
if (s.includes('memoOf(gameWin()).baseline = baselineOf(s);')) { console.log('已修过'); process.exit(0); }
if (!s.includes(OLD)) { console.log('锚点未命中'); process.exit(1); }
s = s.replace(OLD, NEW);
fs.writeFileSync('editor/panel.js', s);
console.log('E.set patched');
