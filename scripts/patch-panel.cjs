// 修补 panel.js：applyTransaction 设值前基线对齐（主分支 + 重放分支）
const fs = require('fs');
let s = fs.readFileSync('editor/panel.js', 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
console.log('line ending:', nl === '\r\n' ? 'CRLF' : 'LF');

let patched = 0;

// 主分支
const a1 = ['      var s = st();', '      wants.forEach(function (wv) { wv.f.set(s, wv.v); });'].join(nl);
if (s.includes(a1)) {
  s = s.replace(a1, [
    '      var s = st();',
    "      // 设值前把基线对齐到当前内存：本次增量 = 新值 − 当前值，",
    '      // 与历史基线是否被失败推送/竞态弄脏无关，任何情况下应用都自洽',
    '      memoOf(w).baseline = baselineOf(s);',
    '      wants.forEach(function (wv) { wv.f.set(s, wv.v); });',
  ].join(nl));
  patched++;
} else console.log('主分支锚点未命中');

// 重放分支
const a2 = ['        var s2 = st();', '        wants.forEach(function (wv) { wv.f.set(s2, wv.v); });'].join(nl);
if (s.includes(a2)) {
  s = s.replace(a2, [
    '        var s2 = st();',
    '        memoOf(w).baseline = baselineOf(s2);',
    '        wants.forEach(function (wv) { wv.f.set(s2, wv.v); });',
  ].join(nl));
  patched++;
} else console.log('重放分支锚点未命中');

fs.writeFileSync('editor/panel.js', s);
console.log('patched:', patched);
