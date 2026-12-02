'use strict';
// 鸡蛋工具箱 · 桌面版
// 本机起一个控制台服务（仅监听 127.0.0.1），用 Edge/Chrome 的 --app 模式开独立应用窗口。
// 窗口里的按钮就是在跑本项目现成的 CLI（机器人 / 每日冲级 / 签到 / 状态），行为与命令行完全一致。
// 关闭应用窗口后服务自动退出（心跳检测），不留后台进程；重复点快捷方式只会再开窗口。

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, exec, execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
process.chdir(ROOT); // 子任务的相对路径（config.json / logs/）都以项目根为准
const PORT = Number(process.env.JIDAN_PORT || 8791);
const APP_MODE = process.argv.includes('--app');

let child = null;      // 当前子进程（机器人或一次性任务，全局只允许一个）
let taskName = null;
let latest = null;     // 最近一次「状态刷新」解析出的积分/经验
let logSeq = 0;
const logBuf = [];
let lastHeartbeat = APP_MODE ? Date.now() : 0;
let hearts = 0;            // 收到的心跳次数（诊断用）
let reaperArmed = false;   // 首次心跳到达后才启用「关窗即退」
const STARTED_AT = Date.now();

function log(text) {
  logBuf.push({ seq: ++logSeq, t: new Date().toTimeString().slice(0, 8), text });
  if (logBuf.length > 600) logBuf.splice(0, logBuf.length - 600);
}

function spawnTask(name, args, env) {
  if (child) return { ok: false, error: `「${taskName}」还在运行，先停止它再试` };
  log(`▶ 启动：${name}  (node src/index.js ${args.join(' ')})`);
  const c = spawn(process.execPath, ['src/index.js', ...args], { cwd: ROOT, env: { ...process.env, ...(env || {}) } });
  child = c; taskName = name;
  let out = '';
  const onData = (d) => {
    out += d.toString('utf8');
    let i;
    while ((i = out.indexOf('\n')) >= 0) {
      const line = out.slice(0, i).replace(/\r$/, '');
      out = out.slice(i + 1);
      if (line.trim()) log(line);
      const m = line.match(/当前状态 (\{.*\})/);
      if (m) { try { latest = { ...JSON.parse(m[1]), at: Date.now() }; } catch { /* 忽略解析失败 */ } }
    }
  };
  c.stdout.on('data', onData);
  c.stderr.on('data', onData);
  // Windows 上孙进程（playwright 的 Edge）可能拖住 stdio 管道，close 会迟迟不来；
  // exit 在进程真正退出时必触发，用谁先到谁生效的 finish 记账
  let done = false;
  const finish = (code) => {
    if (done) return;
    done = true;
    log(`■ 结束：${name}（退出码 ${code ?? '信号终止'}）`);
    const finished = taskName;
    child = null; taskName = null;
    // 任务跑完自动刷新一次状态（状态刷新本身除外，避免自循环）
    if (finished && finished !== '状态刷新' && code === 0) setTimeout(() => spawnTask('状态刷新', ['status']), 800);
  };
  c.on('exit', (code) => finish(code));
  c.on('close', (code) => finish(code));
  return { ok: true };
}

function stopTask() {
  if (!child) return { ok: false, error: '没有正在运行的任务' };
  log(`■ 手动停止：${taskName}`);
  // /T 连子树一起杀（playwright 起的 headless Edge 也在里面）
  exec(`taskkill /pid ${child.pid} /T /F`, () => {});
  return { ok: true };
}

function cleanup() {
  if (child) { try { execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' }); } catch { /* 已退出 */ } }
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(0));

function openAppWindow() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  const exe = candidates.find((p) => fs.existsSync(p));
  if (!exe) { exec(`start "" http://127.0.0.1:${PORT}/`); return; }
  spawn(exe, [`--app=http://127.0.0.1:${PORT}/`, '--window-size=960,860'], { detached: true, stdio: 'ignore' }).unref();
}

function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((r) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > 1e5) req.destroy(); });
    req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } });
  });
}

const ACTIONS = {
  status: () => spawnTask('状态刷新', ['status']),
  levelup: () => spawnTask('每日冲级', ['levelup']),
  checkin: () => spawnTask('签到', ['checkin']),
  // 合并模式：可见窗口里机器人 + 修改器面板共用同一游戏会话，数据统一不再互相覆盖
  bot: () => spawnTask('农场机器人 + 修改器', ['run', '--live'], { JIDAN_WITH_PANEL: '1', JIDAN_HEADLESS: '0' }),
  stop: stopTask,
};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  try {
    if (req.method === 'POST' && u.pathname === '/api/action') {
      const body = await readBody(req);
      const fn = ACTIONS[body.cmd];
      if (!fn) return send(res, 400, 'application/json', JSON.stringify({ ok: false, error: '未知命令' }));
      return send(res, 200, 'application/json', JSON.stringify(fn()));
    }
    if (req.method === 'POST' && u.pathname === '/api/heartbeat') {
      lastHeartbeat = Date.now(); hearts++;
      if (!reaperArmed) reaperArmed = true; // 窗口确认活着，才允许关窗自杀
      return send(res, 200, 'application/json', '{"ok":true}');
    }
    if (req.method === 'POST' && u.pathname === '/api/exit') {
      send(res, 200, 'application/json', '{"ok":true}');
      setTimeout(() => process.exit(0), 150);
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/state') {
      return send(res, 200, 'application/json', JSON.stringify({ running: !!child, task: taskName, latest }));
    }
    if (req.method === 'GET' && u.pathname === '/api/log') {
      const since = Number(u.searchParams.get('since') || 0);
      return send(res, 200, 'application/json',
        JSON.stringify({ lines: logBuf.filter((l) => l.seq > since), seq: logSeq }));
    }
    if (req.method === 'GET' && u.pathname === '/editor') {
      return send(res, 200, 'text/html; charset=utf-8',
        fs.readFileSync(path.join(ROOT, 'editor', 'index.html')));
    }
    if (req.method === 'GET' && u.pathname === '/egg.ico') {
      const ico = path.join(__dirname, 'egg.ico');
      if (fs.existsSync(ico)) return send(res, 200, 'image/x-icon', fs.readFileSync(ico));
    }
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/index.html')) {
      return send(res, 200, 'text/html; charset=utf-8',
        fs.readFileSync(path.join(__dirname, 'public', 'index.html')));
    }
    send(res, 404, 'text/plain; charset=utf-8', '404');
  } catch (e) {
    send(res, 500, 'text/plain; charset=utf-8', String(e.message || e));
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log('工具箱已在运行，直接打开窗口');
    if (APP_MODE) openAppWindow();
    process.exit(0);
  }
  throw e;
});

server.listen(PORT, '127.0.0.1', () => {
  log(`控制台就绪：http://127.0.0.1:${PORT}/`);
  console.log(`鸡蛋工具箱已启动：http://127.0.0.1:${PORT}/`);
  if (APP_MODE) {
    openAppWindow();
    // 启动宽限 120s：等应用窗口加载出页面并送来第一次心跳；之后窗口每 3s 一次心跳，
    // 15s 没有心跳 = 窗口已关，收摊（顺手杀掉还在跑的任务）
    const GRACE_MS = 120_000;
    setInterval(() => {
      const alive = Date.now() - lastHeartbeat < 15000;
      const inGrace = Date.now() - STARTED_AT < GRACE_MS && !reaperArmed;
      if (alive || inGrace) return;
      console.log(reaperArmed ? '应用窗口已关闭，工具箱退出' : '窗口迟迟未连上（超 2 分钟），工具箱退出');
      cleanup();
      process.exit(0);
    }, 4000);
  }
});
