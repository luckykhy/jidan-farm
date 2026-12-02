// 抓 /farm-app/ 这个游戏本体（iframe 里的独立应用）到 capture/farm-app/
import fs from 'node:fs';
import path from 'node:path';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
const base = cfg.baseUrl;
const sid = JSON.parse(fs.readFileSync('auth/state.json', 'utf8')).cookies.find((c) => c.name === 'sid').value;
const H = { cookie: `sid=${sid}` };
const OUT = 'capture/farm-app';
fs.mkdirSync(OUT, { recursive: true });

async function get(u) {
  const r = await fetch(new URL(u, base).href, { headers: H });
  return { url: new URL(u, base).href, status: r.status, type: r.headers.get('content-type') || '', text: await r.text() };
}

const entry = await get('/farm-app/index.html');
console.log('entry:', entry.status, entry.text.length, 'bytes', '| type', entry.type);
fs.writeFileSync(path.join(OUT, 'index.html'), entry.text);
// 相对路径必须以 /farm-app/ 为基准解析，拼到站点根会抓到论坛自己的同名文件
const ROOT = new URL('/farm-app/', base + '/').href;

const refs = new Set();
for (const m of entry.text.matchAll(/(?:src|href)="([^"]+)"/g)) refs.add(m[1]);
for (const m of entry.text.matchAll(/from\s+['"]([^'"]+)['"]/g)) refs.add(m[1]);
for (const m of entry.text.matchAll(/import\s+['"]([^'"]+)['"]/g)) refs.add(m[1]);
for (const m of entry.text.matchAll(/new URL\(\s*['"]([^'"]+)['"]/g)) refs.add(m[1]);

const local = [...refs].filter((u) => !/^(https?:|data:|mailto:)/.test(u) && !u.startsWith('//'));
console.log('引用资源', local.length, '个');
for (const u of local) {
  try {
    const r = await get(new URL(u, ROOT).href);
    const name = path.join(OUT, r.url.slice(ROOT.length).replace(/[?#].*$/, '')).replace(/[/\\]+/g, path.sep);
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, r.text);
    console.log('  ', r.status, name.replace(/\\/g, '/'), r.text.length);
    // 二级引用（JS import / 动态加载）
    if (/javascript/.test(r.type) || /\.(m?js)$/i.test(u)) {
      for (const m of r.text.matchAll(/from\s+['"](\.\/[^'"]+)['"]/g)) {
        const sub = new URL(m[1], r.url).href;
        try {
          const s = await fetch(sub, { headers: H });
          const t = await s.text();
          const sn = path.join(OUT, sub.slice(ROOT.length).replace(/[?#].*$/, '')).replace(/[/\\]+/g, path.sep);
          fs.mkdirSync(path.dirname(sn), { recursive: true });
          fs.writeFileSync(sn, t);
          console.log('     ', s.status, sn.replace(/\\/g, '/'), t.length);
        } catch (e) { console.log('      ERR', sub, e.message); }
      }
    }
  } catch (e) { console.log('   ERR', u, e.message); }
}
