import fs from 'node:fs';
import path from 'node:path';

const FILE = process.env.FARM_BOT_LOG || 'logs/bot.log';
let stream = null;

function ensure() {
  if (stream) return stream;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  stream = fs.createWriteStream(FILE, { flags: 'a' });
  return stream;
}

export function log(level, msg, extra) {
  const line = `${new Date().toISOString()} [${level}] ${msg}${extra ? ' ' + JSON.stringify(extra) : ''}`;
  ensure().write(line + '\n');
  console.log(line);
}

export const info = (m, e) => log('INFO', m, e);
export const warn = (m, e) => log('WARN', m, e);
export const error = (m, e) => log('ERR ', m, e);
