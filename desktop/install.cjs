'use strict';
// 一次性安装：生成应用图标 + VBS 启动器 + 桌面快捷方式「鸡蛋工具箱」
// 图标优先从站点抓 favicon（PNG 直接包进 ICO，Windows 支持），抓不到就用内置画出来的蛋。

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DIR = __dirname;

function fetchBuf(url) {
  return new Promise((res, rej) => {
    https.get(url, { rejectUnauthorized: false }, (r) => {
      if (r.statusCode !== 200) return rej(new Error('HTTP ' + r.statusCode));
      const chunks = [];
      r.on('data', (d) => chunks.push(d));
      r.on('end', () => res(Buffer.concat(chunks)));
    }).on('error', rej);
  });
}

// 把 PNG 包进 ICO 容器（Vista+ 支持压缩 PNG 条目）
function pngToIco(png) {
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  const head = Buffer.alloc(22);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); // ICO, 1 张
  head.writeUInt8(w % 256, 6); head.writeUInt8(h % 256, 7);
  head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}

// 兜底：纯代码画一枚 32x32 蛋形图标（BGRA 原始位图 ICO）
function drawEggIco() {
  const W = 32, H = 32;
  const xor = Buffer.alloc(W * H * 4);
  const px = (x, y, [r, g, b, a]) => {
    const o = ((H - 1 - y) * W + x) * 4;
    xor[o] = b; xor[o + 1] = g; xor[o + 2] = r; xor[o + 3] = a;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - 15.5) / 10.5, dy = (y - 17) / 12.5;
      const d = dx * dx + dy * dy;
      if (d > 1) continue;
      let c = d > 0.87 ? [22, 24, 29, 255] : [255, 248, 238, 255]; // 描边 / 蛋白
      const yx = (x - 13) / 3.6, yy = (y - 13.5) / 4.1;
      if (yx * yx + yy * yy <= 1 && d <= 0.87) c = [35, 166, 245, 255]; // 蛋黄
      px(x, y, c);
    }
  }
  const dib = Buffer.alloc(40);
  dib.writeUInt32LE(40, 0); dib.writeInt32LE(W, 4); dib.writeInt32LE(H * 2, 8);
  dib.writeUInt16LE(1, 12); dib.writeUInt16LE(32, 14);
  const and = Buffer.alloc(H * 4); // 32px 宽 → 每行 4 字节
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(W, 0); entry.writeUInt8(H, 1);
  entry.writeUInt16LE(1, 10); entry.writeUInt16LE(32, 12);
  entry.writeUInt32LE(40 + and.length + xor.length, 8); entry.writeUInt32LE(22, 14);
  return Buffer.concat([head, entry, dib, xor, and]);
}

async function makeIcon() {
  const ico = path.join(DIR, 'egg.ico');
  try {
    const png = await fetchBuf('https://101.42.5.199:3012/img/favicon-64.png?v=' + Date.now());
    if (!(png.length > 24 && png[0] === 0x89 && png[1] === 0x50)) throw new Error('not a png');
    fs.writeFileSync(ico, pngToIco(png));
    console.log('图标：已从站点 favicon 生成 egg.ico');
  } catch {
    fs.writeFileSync(ico, drawEggIco());
    console.log('图标：站点不可达，使用内置蛋形图标');
  }
}

function writeVbs() {
  // 自定位：不写死项目路径，项目挪走也能用
  const vbs = [
    "' 鸡蛋工具箱启动器：后台运行 Node 服务并打开应用窗口",
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'here = fso.GetParentFolderName(WScript.ScriptFullName)',
    'root = fso.GetParentFolderName(here)',
    'Set sh = CreateObject("WScript.Shell")',
    'sh.CurrentDirectory = root',
    'sh.Run "node desktop\\server.cjs --app", 0, False',
  ].join('\r\n');
  fs.writeFileSync(path.join(DIR, 'app.vbs'), vbs, 'utf8');
  console.log('启动器：desktop/app.vbs');
}

function writePs1() {
  const ps = `
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop '鸡蛋工具箱.lnk'
$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut($lnk)
$s.TargetPath = Join-Path $env:SystemRoot 'System32\\wscript.exe'
$s.Arguments = '"' + (Join-Path $root 'desktop\\app.vbs') + '"'
$s.WorkingDirectory = $root
$s.IconLocation = (Join-Path $root 'desktop\\egg.ico') + ',0'
$s.Description = '鸡蛋社区工具箱：农场机器人 · 每日冲级 · 签到 · 存档修改器'
$s.WindowStyle = 7
$s.Save()
Write-Output ('OK ' + $lnk)
`;
  // BOM 让 PowerShell 按UTF-8 读中文
  fs.writeFileSync(path.join(DIR, 'create-shortcut.ps1'), '\ufeff' + ps.trim() + '\n', 'utf8');
}

async function main() {
  await makeIcon();
  writeVbs();
  writePs1();
  const out = execFileSync('powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(DIR, 'create-shortcut.ps1')],
    { encoding: 'utf8' }).trim();
  console.log(out);
  console.log('桌面快捷方式已创建，双击「鸡蛋工具箱」即可打开');
  // 顺手把窗口打开，验证整条链路
  const { spawn } = require('node:child_process');
  spawn(process.execPath, [path.join(DIR, 'server.cjs'), '--app'], { cwd: ROOT, detached: true, stdio: 'ignore' }).unref();
  console.log('工具箱窗口已在启动…');
}

main().catch((e) => { console.error('安装失败：' + (e.message || e)); process.exit(1); });
