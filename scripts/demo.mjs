// Nizem ER — Demo mode
// Creates a temporary SQLite database with sample data, starts the app,
// and deletes everything when you stop it (Ctrl+C). Nothing is kept.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = path.join(root, 'server');
// remove leftovers from a previous demo run that was force-closed
for (const d of fs.readdirSync(os.tmpdir())) {
  if (d.startsWith('nizem-demo-')) { try { fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true }); } catch {} }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nizem-demo-'));
const env = {
  ...process.env,
  DATABASE_URL: 'file:' + path.join(tmp, 'demo.db').replace(/\\/g, '/'),
  JWT_SECRET: crypto.randomBytes(32).toString('hex'),
  BACKUP_DIR: path.join(tmp, 'backups'),
  DEMO_PASSWORD: 'demo1234',
  PORT: process.env.PORT || '4000',
  TZ: 'Africa/Cairo',
};
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: server, env, stdio: 'inherit', shell: true });
  if (r.status !== 0) { cleanup(); process.exit(r.status ?? 1); }
};
function cleanup() { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }

console.log('▶ Creating a temporary demo database…');
run('npx', ['prisma', 'db', 'push']);
run('npx', ['tsx', 'src/seed.ts', '--demo']);
console.log(`\n✔ Demo ready → http://localhost:${env.PORT}`);
console.log('   owner   / demo1234   (shop owner)');
console.log('   cashier / demo1234   (cashier)');
console.log('   Data is temporary and is deleted when you press Ctrl+C.\n');

const app = spawn('npx', ['tsx', 'src/index.ts'], { cwd: server, env, stdio: 'inherit', shell: true });
const stop = () => { app.kill(); cleanup(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
app.on('exit', () => { cleanup(); process.exit(0); });
