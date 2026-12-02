// 构建：panel.js 是唯一源码，派生出 index.html 内嵌版、扩展 content.js、油猴脚本
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const panel = fs.readFileSync(path.join(dir, 'panel.js'), 'utf8');

// 1) 工具主页（内嵌面板源码）
let html = fs.readFileSync(path.join(dir, 'index.template.html'), 'utf8');
const safe = panel.replace(/<\/script/gi, '<\\/script');
html = html.replace('/*__PANEL_SRC__*/', () => safe);
fs.writeFileSync(path.join(dir, 'index.html'), html);

// 2) 浏览器扩展的 content.js
fs.mkdirSync(path.join(dir, 'auto-extension'), { recursive: true });
fs.writeFileSync(path.join(dir, 'auto-extension', 'content.js'), panel);

// 3) Tampermonkey 油猴脚本
const userjs = [
  '// ==UserScript==',
  '// @name         农场修改器（鸡蛋社区调试）',
  '// @namespace    local-devtools',
  '// @version      1.3',
  '// @description  打开 /farm 自动弹出存档修改面板，仅用于自己游戏的本地调试',
  '// @match        https://101.42.5.199:3012/farm',
  '// @match        https://101.42.5.199:3012/farm/',
  '// @run-at       document-idle',
  '// @grant        none',
  '// ==/UserScript==',
  '',
  panel,
].join('\n');
fs.writeFileSync(path.join(dir, 'farm-editor.user.js'), userjs);

console.log('panel.js           :', panel.length, 'chars');
console.log('index.html         :', html.length, 'chars');
console.log('auto-extension/content.js 已生成');
console.log('farm-editor.user.js 已生成');
