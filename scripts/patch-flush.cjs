// 修补 flush 补桩：基线只在推送成功后推进（失败保留旧基线 → 下次按同增量重试）
const fs = require('fs');

const OLD = [
  "    sy.__editorMergePatched = true;",
    '    var orig = sy.flush.bind(sy);',
    '    sy.flush = function (reason) {',
    '      return mergeCounters().then(function () { return orig(reason); });',
    '    };',
].join('\n');

const NEW = [
  "    sy.__editorMergePatched = true;",
    '    var orig = sy.flush.bind(sy);',
    '    sy.flush = function (reason) {',
    '      return mergeCounters().then(function () { return orig(reason); }).then(function (r) {',
    '        // 推送成功才把基线推进到内存现值；失败保留旧基线，下次合并按同增量重试，不丢改动',
    '        var s2 = st();',
    '        if (s2) memoOf(w).baseline = baselineOf(s2);',
    '        return r;',
    '      });',
    '    };',
].join('\n');

for (const file of ['editor/panel.js', 'src/live.js']) {
  let s = fs.readFileSync(file, 'utf8');
  if (s.includes('.then(function (r) {')) {
    console.log(file, ': 已经修过，跳过');
    continue;
  }
  if (!s.includes(OLD)) { console.log(file, ': 锚点未命中'); continue; }
  s = s.replace(OLD, NEW);
  fs.writeFileSync(file, s);
  console.log(file, ': patched');
}
