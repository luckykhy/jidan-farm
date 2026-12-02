// 小工具：在游戏源码里按关键词扫行，避开 cmd 对 < > | 的重定向问题
import fs from 'node:fs';
const [,, file = 'render.farm.js', ...pats] = process.argv;
const re = pats.length ? pats.map((p) => new RegExp(p, 'i')) : [/data-/, /class/];
const base = file.includes('/') ? file : 'capture/farm-app/js/' + file;
const lines = fs.readFileSync(base, 'utf8').split(/\r?\n/);
lines.forEach((l, i) => {
  if (re.some((r) => r.test(l))) console.log(String(i + 1).padStart(4) + ': ' + l.trim().slice(0, 170));
});
