// 从会话数据库重放 Write/Edit，还原 jidan-farm 项目
// - 路径归一：C:\Users\25789\.zcode\workspace\default / D:\zcode-home\workspace\default 视为同一根
// - 目录映射：farm-bot/* → 项目根，farm-editor/* → editor/*，jidan-farm/* → 项目根
// - 去重：会话 fork 导致同一操作在父子会话各存一份，按 (工具,路径,入参哈希) 折叠
// - 只重放 status=completed 的操作；失败逐条记录
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DB = 'D:/zcode-home/cli/db/db.sqlite';
const OUT = 'D:/Portable/1-code/projects/jidan-farm';
const ROOTS = ['c:/users/25789/.zcode/workspace/default/', 'd:/zcode-home/workspace/default/'];

function relPath(p) {
  const s = String(p).replace(/\\/g, '/');
  const low = s.toLowerCase();
  let rest = null;
  for (const r of ROOTS) if (low.startsWith(r)) { rest = s.slice(r.length); break; }
  if (!rest) return null;
  const seg = rest.split('/');
  const top = seg.shift();
  if (top === 'farm-bot') return seg.join('/');
  if (top === 'farm-editor') return ['editor', ...seg].join('/');
  if (top === 'jidan-farm') return seg.join('/');
  return null;
}

const db = new DatabaseSync(DB, { readOnly: true });
const rows = db.prepare(
  "SELECT id, time_created, data FROM part WHERE json_valid(data) AND json_extract(data,'$.type')='tool' AND json_extract(data,'$.tool') IN ('Write','Edit') ORDER BY time_created, id"
).all();

const ops = [];
let skippedNotProject = 0, skippedErrored = 0;
for (const r of rows) {
  let p; try { p = JSON.parse(r.data); } catch { continue; }
  const inp = p.state && p.state.input;
  if (!inp || !inp.file_path) { skippedNotProject++; continue; }
  const rel = relPath(inp.file_path);
  if (!rel) { skippedNotProject++; continue; }
  if (p.state.status && p.state.status !== 'completed') { skippedErrored++; continue; }
  const isWrite = p.tool === 'Write';
  if (isWrite && typeof inp.content !== 'string') { skippedNotProject++; continue; }
  if (!isWrite && (typeof inp.old_string !== 'string' || typeof inp.new_string !== 'string')) { skippedNotProject++; continue; }
  const h = crypto.createHash('sha1').update(JSON.stringify(inp)).digest('hex');
  ops.push({ t: r.time_created, id: r.id, tool: p.tool, rel, inp, key: p.tool + '|' + rel + '|' + h });
}

// 去重：同一操作（fork 副本）只保留最早一条
const seen = new Set();
const uniq = [];
for (const o of ops) { if (seen.has(o.key)) continue; seen.add(o.key); uniq.push(o); }

// 重放
const applied = [], failures = [];
const counts = {};
for (const o of uniq) {
  const abs = path.join(OUT, o.rel);
  try {
    if (o.tool === 'Write') {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, o.inp.content, 'utf8');
      applied.push({ rel: o.rel, tool: 'Write', bytes: Buffer.byteLength(o.inp.content) });
      counts[o.rel] = (counts[o.rel] || 0) + 1;
    } else {
      if (!fs.existsSync(abs)) { failures.push({ rel: o.rel, why: '文件不存在，Edit 无基底', t: o.t }); continue; }
      const cur = fs.readFileSync(abs, 'utf8');
      const old = o.inp.old_string, neu = o.inp.new_string;
      if (!cur.includes(old)) { failures.push({ rel: o.rel, why: 'old_string 未匹配', t: o.t, sample: old.slice(0, 60) }); continue; }
      const next = o.inp.replace_all ? cur.split(old).join(neu)
        : cur.slice(0, cur.indexOf(old)) + neu + cur.slice(cur.indexOf(old) + old.length);
      fs.writeFileSync(abs, next, 'utf8');
      applied.push({ rel: o.rel, tool: 'Edit', bytes: Buffer.byteLength(next) });
      counts[o.rel] = (counts[o.rel] || 0) + 1;
    }
  } catch (e) {
    failures.push({ rel: o.rel, why: '异常: ' + e.message, t: o.t });
  }
}

// 报告
const files = [...new Set(applied.map((a) => a.rel))].sort();
const lines = [];
lines.push(`DB 中 Write/Edit 记录: ${rows.length}`);
lines.push(`项目相关: ${ops.length}，去重后: ${uniq.length}（跳过非项目 ${skippedNotProject}，跳过报错操作 ${skippedErrored}）`);
lines.push(`成功操作: ${applied.length}，失败: ${failures.length}`);
lines.push(`还原文件数: ${files.length}`);
lines.push('');
lines.push('=== 文件清单（操作次数 / 最终字节）===');
const lastBytes = {};
for (const a of applied) lastBytes[a.rel] = a.bytes;
for (const f of files) lines.push(`  ${String(counts[f]).padStart(3)}x  ${String(lastBytes[f]).padStart(7)}B  ${f}`);
if (failures.length) {
  lines.push('');
  lines.push('=== 失败明细 ===');
  for (const f of failures) lines.push(`  ${f.rel}  ${f.why}${f.sample ? '  «' + f.sample + '»' : ''}`);
}
fs.writeFileSync('recover-run.txt', lines.join('\n'), 'utf8');
console.log(`还原完成：${applied.length} 次操作，${files.length} 个文件，失败 ${failures.length} 条 → recover-run.txt`);
