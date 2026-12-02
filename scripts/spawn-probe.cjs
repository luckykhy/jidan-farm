// 复现桌面服务的 spawn 方式，测量子进程退出耗时
const { spawn } = require('node:child_process');
const t = Date.now();
const c = spawn(process.execPath, ['src/index.js', 'status'], { cwd: process.cwd() });
c.stdout.on('data', (d) => process.stdout.write(d));
c.stderr.on('data', (d) => process.stderr.write(d));
c.on('exit', (code) => console.log(`\n[EXIT] ${Date.now() - t}ms code=${code}`));
c.on('close', (code) => console.log(`[CLOSE] ${Date.now() - t}ms code=${code}`));
setTimeout(() => { console.log('[TIMEOUT] 60s 未退出，杀掉'); c.kill(); }, 60000);
