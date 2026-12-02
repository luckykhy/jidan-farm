// 一次性准备：用 config.json 的账号登录，写出 Playwright 的 auth/state.json，
// 并把线上农场页面源码存到 capture/farm-live.html 供人工核对选择器。
// 只打印摘要，不打印 token。
import fs from 'node:fs';
import path from 'node:path';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
const base = cfg.baseUrl;
const { username, password } = cfg.credentials;

const r = await fetch(base + '/login', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ username, password, next: cfg.farmPath || '/farm' }).toString(),
  redirect: 'manual',
});
const sc = r.headers.getSetCookie?.() || [r.headers.get('set-cookie')].filter(Boolean);
console.log('login:', r.status, '->', r.headers.get('location'), '| set-cookie entries:', sc.length);
const sid = sc.map((c) => c.match(/^sid=([^;]+)/)?.[1]).filter(Boolean)[0];
if (!sid) { console.error('没拿到 sid，可能被限流或密码错'); process.exit(1); }
const attrs = sc.find((c) => c.startsWith('sid=')) || '';
const maxAge = Number(attrs.match(/Max-Age=(\d+)/)?.[1] || 2592000);
const host = new URL(base).hostname;

const state = {
  cookies: [{
    name: 'sid', value: sid, domain: host, path: '/',
    expires: Math.floor(Date.now() / 1000) + maxAge,
    httpOnly: /HttpOnly/i.test(attrs), secure: /Secure/i.test(attrs),
    sameSite: /SameSite=(Strict|None|Lax)/i.test(attrs) ? attrs.match(/SameSite=(\w+)/i)[1] : 'Lax',
  }],
  origins: [],
};
fs.mkdirSync('auth', { recursive: true });
fs.writeFileSync(path.join('auth', 'state.json'), JSON.stringify(state, null, 2));
console.log('已写 auth/state.json（sid 长度 ' + sid.length + '，有效期 ' + maxAge + ' 秒）');

const page = await fetch(base + (cfg.farmPath || '/farm'), { headers: { cookie: `sid=${sid}` } });
const html = await page.text();
fs.mkdirSync('capture', { recursive: true });
fs.writeFileSync('capture/farm-live.html', html);
console.log('已存 capture/farm-live.html:', page.status, 'bytes', html.length,
  '| title', (html.match(/<title>([^<]*)</) || [])[1]);

// 顺带把页面引用的脚本/样式抓下来，便于看清游戏逻辑在哪
const urls = new Set();
for (const m of html.matchAll(/<script[^>]+src="([^"]+)"/g)) urls.add(m[1]);
for (const m of html.matchAll(/<link[^>]+href="([^"]+\.css[^"]*)"/g)) urls.add(m[1]);
fs.mkdirSync('capture/assets', { recursive: true });
for (const u of urls) {
  const abs = new URL(u, base).href;
  try {
    const res = await fetch(abs, { headers: { cookie: `sid=${sid}` } });
    const t = await res.text();
    const name = 'capture/assets/' + abs.split('/').pop().split('?')[0].replace(/[^\w.-]/g, '_');
    fs.writeFileSync(name, t);
    console.log('  ', res.status, name, t.length, 'bytes');
  } catch (e) { console.log('   ERR', abs, e.message); }
}
