// نقطة تشغيل الخادم داخل برنامج سطح المكتب (Electron).
// يجب ضبط DATABASE_URL و BACKUP_DIR و JWT_SECRET و TZ قبل تحميل هذا الملف.
import type { Server } from 'node:http';
import { prisma, getSettings } from './lib/core.js';
import { createApp } from './app.js';
import { initSchemaIfNeeded, seedBase } from './lib/bootstrap.js';
import { startScheduler, createBackup } from './lib/backup.js';
import { runMigrations } from './lib/migrations.js';

export async function startDesktopServer(opts: { port: number; clientDist: string; initSql: string }) {
  const created = await initSchemaIfNeeded(opts.initSql);
  const migrated = await runMigrations();
  await seedBase();
  const app = createApp({ clientDist: opts.clientDist });
  const server: Server = await new Promise((resolve, reject) => {
    const s = app.listen(opts.port, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });
  startScheduler();
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : opts.port;
  process.env.NIZEM_PORT = String(port); // يحتاجه الوصول من الموبايل (Tailscale)
  return { port, createdDatabase: created, migrated };
}

/** نسخة احتياطية عند إغلاق البرنامج إن مر على آخر نسخة أكثر من 12 ساعة */
export async function backupOnExit() {
  try {
    const s = await getSettings();
    if (s.auto_backup_enabled !== 'true') return;
    const last = await prisma.backupLog.findFirst({ where: { status: 'SUCCESS' }, orderBy: { backupDate: 'desc' } });
    if (!last || Date.now() - last.backupDate.getTime() > 12 * 3600 * 1000) await createBackup('auto');
  } catch (e) {
    console.error(e);
  } finally {
    await prisma.$disconnect();
  }
}
