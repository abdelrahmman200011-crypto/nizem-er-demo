import { Router } from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { prisma, ah, fail, parse, zId, DEFAULT_SETTINGS, getSettings } from '../lib/core.js';
import { requireAuth, requirePerm, can, issueSession } from '../lib/auth.js';
import { closeAllLiveClients } from '../lib/events.js';
import { disableRemote, enableRemote, isLocalRequest, remoteStatus } from '../lib/remote.js';
import { audit } from '../lib/ledger.js';
import { createBackup, listBackupFiles, safeBackupPath, restoreBackup } from '../lib/backup.js';

export const systemRouter = Router();

// ───────── التنبيهات ─────────
systemRouter.get(
  '/notifications',
  ah(async (req, res) => {
    const where: any = can(req, 'sales.void') ? {} : { audience: 'all' };
    if (!can(req, 'inventory.view')) where.type = { notIn: ['LOW_STOCK', 'EXPIRY'] };
    const [rows, unread] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { id: 'desc' }, take: 50 }),
      prisma.notification.count({ where: { ...where, isRead: false } }),
    ]);
    res.json({ rows, unread });
  }),
);
systemRouter.post(
  '/notifications/:id/read',
  ah(async (req, res) => {
    await prisma.notification.update({ where: { id: parse(zId, req.params.id) }, data: { isRead: true } });
    res.json({ ok: true });
  }),
);
systemRouter.post(
  '/notifications/read-all',
  ah(async (req, res) => {
    const where: any = can(req, 'sales.void') ? {} : { audience: 'all' };
    await prisma.notification.updateMany({ where: { ...where, isRead: false }, data: { isRead: true } });
    res.json({ ok: true });
  }),
);

// ───────── الإعدادات ─────────
systemRouter.get(
  '/settings',
  requirePerm('settings.manage'),
  ah(async (_req, res) => res.json(await getSettings())),
);
systemRouter.put(
  '/settings',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    const body = parse(z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])), req.body);
    const changed: Record<string, string> = {};
    for (const [k, v] of Object.entries(body)) {
      if (!(k in DEFAULT_SETTINGS)) continue;
      const val = String(v);
      await prisma.setting.upsert({ where: { settingKey: k }, create: { settingKey: k, settingValue: val }, update: { settingValue: val } });
      changed[k] = val;
    }
    await audit(prisma, req.user!.id, 'UPDATE', 'settings', null, changed);
    res.json({ ok: true });
  }),
);

// ───────── النسخ الاحتياطي ─────────
systemRouter.get(
  '/backups',
  requirePerm('settings.manage'),
  ah(async (_req, res) => {
    const logs = await prisma.backupLog.findMany({ orderBy: { id: 'desc' }, take: 30 });
    res.json({ files: listBackupFiles(), logs });
  }),
);
systemRouter.post(
  '/backups',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    const r = await createBackup('manual');
    await audit(prisma, req.user!.id, 'BACKUP', 'system', null, r);
    res.json(r);
  }),
);
systemRouter.get(
  '/backups/:file',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    let p: string;
    try {
      p = safeBackupPath(req.params.file);
    } catch {
      return fail(400, 'اسم ملف غير صالح');
    }
    if (!fs.existsSync(p)) fail(404, 'الملف غير موجود');
    res.download(p);
  }),
);
systemRouter.post(
  '/backups/restore',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ fileName: z.string().optional(), data: z.any().optional(), confirm: z.literal('RESTORE') }), req.body);
    let payload = b.data;
    if (b.fileName) {
      const p = safeBackupPath(b.fileName);
      if (!fs.existsSync(p)) fail(404, 'الملف غير موجود');
      payload = JSON.parse(fs.readFileSync(p, 'utf8'));
    }
    if (!payload) fail(400, 'اختر ملف النسخة الاحتياطية');
    try {
      await restoreBackup(payload);
    } catch (e: any) {
      fail(400, `فشلت الاستعادة ولم تتغير البيانات: ${e?.message ?? e}`);
    }
    // الاستعادة تُنهي كل الجلسات؛ من نفّذها يبقى مسجّلًا إن كان حسابه موجودًا ونشطًا في النسخة المستعادة
    closeAllLiveClients();
    const me = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (me?.isActive && me.username === req.user!.username) await issueSession(req, res, me.id);
    // المستخدم الحالي قد لا يكون موجودًا في النسخة المستعادة
    await audit(prisma, null, 'RESTORE', 'system', null, { by: req.user!.username, fileName: b.fileName ?? 'upload' });
    res.json({ ok: true });
  }),
);

// ───────── الوصول من الموبايل (Tailscale) ─────────
systemRouter.get(
  '/remote/status',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    res.json({ ...(await remoteStatus()), local: isLocalRequest(req) });
  }),
);

// التفعيل والإيقاف من جهاز المحل نفسه فقط (حتى لا يقطع أحد الوصول من الموبايل أو يفتحه للعامة عن طريق الخطأ)
for (const [path, fn, action] of [
  ['/remote/enable', (b: any) => enableRemote(b?.mode === 'public' ? 'public' : 'private'), 'REMOTE_ENABLE'],
  ['/remote/disable', () => disableRemote(), 'REMOTE_DISABLE'],
] as const) {
  systemRouter.post(
    path,
    requirePerm('settings.manage'),
    ah(async (req, res) => {
      if (!isLocalRequest(req)) fail(403, 'تفعيل أو إيقاف الوصول من الموبايل يتم من برنامج المحل على اللابتوب فقط', 'LOCAL_ONLY');
      const r = await fn(req.body);
      await audit(prisma, req.user!.id, action, 'system', null, { ok: r.ok, mode: req.body?.mode ?? undefined, error: (r as any).error ?? undefined });
      if (!r.ok) return res.status(409).json({ error: (r as any).error, code: 'REMOTE_FAILED', data: { consentUrl: (r as any).consentUrl ?? null } });
      res.json({ ok: true, status: await remoteStatus() });
    }),
  );
}
