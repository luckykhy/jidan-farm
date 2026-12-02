// 修补 live.js（机器人侧）flush 补桩：基线只在推送成功后推进
const fs = require('fs');
let s = fs.readFileSync('src/live.js', 'utf8');
const OLD = '      sy.flush = function (reason) { return mergeCounters().then(() => orig(reason)); };';
const NEW = [
  '      sy.flush = function (reason) {',
  '        return mergeCounters().then(() => orig(reason)).then((r) => {',
  '          // 推送成功才把基线推进到内存现值；失败保留旧基线，下次按同增量重试',
  '          memo.baseline = baseOf(F.state);',
  '          return r;',
  '        });',
  '      };',
].join('\n');
if (s.includes('memo.baseline = baseOf(F.state);')) { console.log('live.js 已修过'); process.exit(0); }
if (!s.includes(OLD)) { console.log('锚点未命中'); process.exit(1); }
s = s.replace(OLD, NEW);
fs.writeFileSync('src/live.js', s);
console.log('live.js patched');
