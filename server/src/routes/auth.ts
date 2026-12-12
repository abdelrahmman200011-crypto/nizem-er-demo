import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma, ah, fail, parse, zStr, getSettings, invalidateUserNames, zId } from '../lib/core.js';
import jwt from 'jsonwebtoken';
import { issueSession, loadAuthUser, requireAuth, COOKIE, requirePerm, PERMISSIONS, AuthUser, revokeSessions, can } from '../lib/auth.js';
import { audit } from '../lib/ledger.js';
import { isLocalRequest } from '../lib/remote.js';

export const authRouter = Router();

// حماية من تخمين كلمات المرور (مهمة لما الرابط يبقى مفتوح للعامة):
//  • 5 محاولات غلط لنفس الاسم من نفس الجهاز → إيقاف 5 دقائق للجهاز ده بس (فمحدش غريب يقدر يقفل الدخول على صاحب المحل)
//  • 25 محاولة غلط لنفس الاسم من أي مكان → إيقاف 15 دقيقة للدخول من بره (اللابتوب نفسه دايمًا يقدر يدخل)
//  • 10 محاولات غلط من بره خلال 10 دقايق → تنبيه لصاحب المحل (مرة كل ساعة)
const attempts = new Map<string, { fails: number; until: number }>();
const NAME_MAX = 25;
const recentRemoteFails: number[] = [];
let lastAlert = 0;
async function noteRemoteFail() {
  const now = Date.now();
  recentRemoteFails.push(now);
  while (recentRemoteFails.length && recentRemoteFails[0] < now - 10 * 60 * 1000) recentRemoteFails.shift();
  if (recentRemoteFails.length >= 10 && now - lastAlert > 60 * 60 * 1000) {
    lastAlert = now;
    await prisma.notification
      .create({ data: { type: 'SECURITY', title: '⚠ محاولات دخول غلط كتير', message: `${recentRemoteFails.length} محاولة دخول غلط من بره المحل في آخر 10 دقايق. لو مش انت، خلّي الباسوردات أقوى، أو اقفل الرابط المفتوح من «الإعدادات ← الوصول من الموبايل».`, audience: 'owner' } })
      .catch(() => undefined);
  }
}

export const meJson = (u: AuthUser) => ({
  seenTips: u.seenTips,
  id: u.id,
  name: u.name,
  username: u.username,
  role: u.role,
  roleName: u.roleName,
  isOwner: u.isOwner,
  discountLimitPercent: u.discountLimitPercent,
  mustChangePassword: u.mustChangePassword,
  permissions: [...u.permissions],
});

authRouter.post(
  '/auth/login',
  ah(async (req, res) => {
    const { username, password, remember, deviceName } = parse(
      z.object({ username: zStr.min(1), password: z.string().min(1), remember: z.boolean().optional(), deviceName: z.string().max(60).optional() }),
      req.body,
    );
    const name = username.toLowerCase();
    const local = isLocalRequest(req);
    const key = `${name}|${local ? 'local' : req.ip ?? ''}`;
    const nameKey = `name:${name}`;
    const blocked = [attempts.get(key), local ? undefined : attempts.get(nameKey)].find((a) => a && a.until > Date.now());
    if (blocked) {
      fail(429, `تم إيقاف الدخول مؤقتًا بسبب محاولات خاطئة متكررة. حاول بعد ${Math.ceil((blocked.until - Date.now()) / 60000)} دقيقة`);
    }
    const user = await prisma.user.findUnique({ where: { username } });
    const ok = !!user && user.isActive && (await bcrypt.compare(password, user.passwordHash));
    if (!ok) {
      const cur = attempts.get(key) ?? { fails: 0, until: 0 };
      cur.fails += 1;
      if (cur.fails >= 5) {
        cur.until = Date.now() + 5 * 60 * 1000;
        cur.fails = 0;
      }
      attempts.set(key, cur);
      if (!local) {
        const all = attempts.get(nameKey) ?? { fails: 0, until: 0 };
        all.fails += 1;
        if (all.fails >= NAME_MAX) {
          all.until = Date.now() + 15 * 60 * 1000;
          all.fails = 0;
        }
        attempts.set(nameKey, all);
        await noteRemoteFail();
      }
      await audit(prisma, user?.id, 'LOGIN_FAILED', 'user', user?.id, { username, ip: req.ip });
      fail(401, 'اسم المستخدم أو كلمة المرور غير صحيحة');
    }
    attempts.delete(key);
    await prisma.user.update({ where: { id: user!.id }, data: { lastLoginAt: new Date() } });
    const session = await issueSession(req, res, user!.id, { remember, deviceName });
    await audit(prisma, user!.id, 'LOGIN', 'user', user!.id, { ip: req.ip, device: session.deviceName, remember: !!remember });
    const me = await loadAuthUser(user!.id);
    res.json({ user: meJson(me!) });
  }),
);

authRouter.post(
  '/auth/logout',
  ah(async (req, res) => {
    // إنهاء الجلسة في قاعدة البيانات أيضًا، فلا يمكن إعادة استخدام الرمز
    try {
      const p: any = jwt.decode(req.cookies?.[COOKIE] ?? '');
      if (p?.sid) await revokeSessions({ id: String(p.sid) }, Number(p.uid) || undefined);
    } catch {
      /* رمز تالف: يكفي مسح الكوكي */
    }
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  }),
);

// ───────── الأجهزة المسجّل دخولها ─────────
// المالك (إدارة المستخدمين) يرى كل الأجهزة؛ أي مستخدم آخر يرى أجهزته فقط
authRouter.get(
  '/auth/sessions',
  requireAuth,
  ah(async (req, res) => {
    const all = can(req, 'users.manage');
    const rows = await prisma.userSession.findMany({
      where: { revokedAt: null, expiresAt: { gt: new Date() }, ...(all ? {} : { userId: req.user!.id }) },
      include: { user: { select: { name: true, username: true } } },
      orderBy: { lastSeenAt: 'desc' },
    });
    res.json(
      rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        userName: r.user.name,
        username: r.user.username,
        deviceName: r.deviceName,
        ip: r.ip,
        createdAt: r.createdAt,
        lastSeenAt: r.lastSeenAt,
        expiresAt: r.expiresAt,
        current: r.id === req.sessionId,
      })),
    );
  }),
);

authRouter.post(
  '/auth/sessions/:id/revoke',
  requireAuth,
  ah(async (req, res) => {
    const id = String(req.params.id);
    const s = await prisma.userSession.findUnique({ where: { id } });
    if (!s || (s.userId !== req.user!.id && !can(req, 'users.manage'))) fail(404, 'الجلسة غير موجودة');
    await revokeSessions({ id }, req.user!.id);
    await audit(prisma, req.user!.id, 'SESSION_REVOKE', 'user', s!.userId, { session: s!.deviceName });
    if (id === req.sessionId) res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/auth/sessions/revoke-others',
  requireAuth,
  ah(async (req, res) => {
    const n = await revokeSessions({ userId: req.user!.id, exceptId: req.sessionId }, req.user!.id);
    await audit(prisma, req.user!.id, 'SESSION_REVOKE_OTHERS', 'user', req.user!.id, { count: n });
    res.json({ ok: true, count: n });
  }),
);

authRouter.get(
  '/auth/me',
  requireAuth,
  ah(async (req, res) => {
    const s = await getSettings();
    res.json({
      user: meJson(req.user!),
      settings: {
        shop_name: s.shop_name,
        shop_phone: s.shop_phone,
        shop_address: s.shop_address,
        currency_symbol: s.currency_symbol,
        tax_enabled: s.tax_enabled,
        tax_rate: s.tax_rate,
        allow_negative_stock: s.allow_negative_stock,
        auto_open_packs: s.auto_open_packs,
        receipt_footer: s.receipt_footer,
        receipt_width_mm: s.receipt_width_mm,
      },
    });
  }),
);

// ───────── الشروحات (أول مرة) ─────────
authRouter.post(
  '/auth/tips',
  requireAuth,
  ah(async (req, res) => {
    const { id } = parse(z.object({ id: z.string().regex(/^[a-z0-9._-]{1,40}$/) }), req.body);
    const seen = [...new Set([...req.user!.seenTips, id])].slice(-100);
    await prisma.user.update({ where: { id: req.user!.id }, data: { seenTips: JSON.stringify(seen) } });
    res.json({ ok: true, seenTips: seen });
  }),
);
authRouter.post(
  '/auth/tips/reset',
  requireAuth,
  ah(async (req, res) => {
    await prisma.user.update({ where: { id: req.user!.id }, data: { seenTips: '[]' } });
    res.json({ ok: true, seenTips: [] });
  }),
);

authRouter.post(
  '/auth/change-password',
  requireAuth,
  ah(async (req, res) => {
    const { currentPassword, newPassword } = parse(
      z.object({ currentPassword: z.string(), newPassword: z.string().min(6, 'كلمة المرور 6 أحرف على الأقل') }),
      req.body,
    );
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (!(await bcrypt.compare(currentPassword, u.passwordHash))) fail(400, 'كلمة المرور الحالية غير صحيحة');
    await prisma.user.update({
      where: { id: u.id },
      data: { passwordHash: await bcrypt.hash(newPassword, 10), mustChangePassword: false },
    });
    // تغيير كلمة المرور يُخرج كل الأجهزة الأخرى
    const n = await revokeSessions({ userId: u.id, exceptId: req.sessionId }, u.id);
    await audit(prisma, u.id, 'CHANGE_PASSWORD', 'user', u.id, { otherDevicesSignedOut: n });
    res.json({ ok: true });
  }),
);

// ───────── إدارة المستخدمين ─────────
export const usersRouter = Router();
usersRouter.use(['/users', '/roles'], requirePerm('users.manage'));

usersRouter.get(
  '/users',
  ah(async (_req, res) => {
    const users = await prisma.user.findMany({ include: { role: true }, orderBy: { id: 'asc' } });
    res.json(
      users.map((u) => ({
        id: u.id,
        name: u.name,
        username: u.username,
        role: u.role.name,
        roleName: u.role.displayName,
        isActive: u.isActive,
        discountLimitPercent: u.discountLimitPercent,
        mustChangePassword: u.mustChangePassword,
        lastLoginAt: u.lastLoginAt,
        createdAt: u.createdAt,
      })),
    );
  }),
);

const userBody = z.object({
  name: zStr.min(2),
  username: zStr.min(3).regex(/^[a-zA-Z0-9_.]+$/, 'حروف إنجليزية وأرقام فقط'),
  password: z.string().min(6).optional(),
  role: z.enum(['owner', 'employee']),
  discountLimitPercent: z.coerce.number().min(0).max(100).default(0),
  isActive: z.boolean().default(true),
});

usersRouter.post(
  '/users',
  ah(async (req, res) => {
    const b = parse(userBody, req.body);
    if (!b.password) fail(400, 'كلمة المرور مطلوبة');
    const role = await prisma.role.findUniqueOrThrow({ where: { name: b.role } });
    const u = await prisma.user.create({
      data: {
        name: b.name,
        username: b.username,
        passwordHash: await bcrypt.hash(b.password!, 10),
        roleId: role.id,
        discountLimitPercent: b.discountLimitPercent,
        isActive: b.isActive,
        mustChangePassword: true,
      },
    });
    invalidateUserNames();
    await audit(prisma, req.user!.id, 'CREATE', 'user', u.id, { username: u.username, role: b.role });
    res.json({ id: u.id });
  }),
);

usersRouter.put(
  '/users/:id',
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(userBody.partial(), req.body);
    const target = await prisma.user.findUniqueOrThrow({ where: { id }, include: { role: true } });
    const newRole = b.role ?? target.role.name;
    const willBeActive = b.isActive ?? target.isActive;
    if (target.role.name === 'owner' && (newRole !== 'owner' || !willBeActive)) {
      const owners = await prisma.user.count({ where: { isActive: true, role: { name: 'owner' } } });
      if (owners <= 1) fail(400, 'لا يمكن إيقاف أو تغيير دور المالك الوحيد للنظام');
    }
    const data: any = {};
    if (b.name) data.name = b.name;
    if (b.username) data.username = b.username;
    if (b.discountLimitPercent !== undefined) data.discountLimitPercent = b.discountLimitPercent;
    if (b.isActive !== undefined) data.isActive = b.isActive;
    if (b.role) data.roleId = (await prisma.role.findUniqueOrThrow({ where: { name: b.role } })).id;
    if (b.password) {
      data.passwordHash = await bcrypt.hash(b.password, 10);
      data.mustChangePassword = id !== req.user!.id;
    }
    await prisma.user.update({ where: { id }, data });
    invalidateUserNames();
    // إعادة تعيين كلمة المرور أو إيقاف الحساب يُنهي كل جلسات هذا المستخدم (عدا جلسة من نفّذ التعديل)
    if (b.password || b.isActive === false) await revokeSessions({ userId: id, exceptId: req.sessionId }, req.user!.id);
    await audit(prisma, req.user!.id, b.password ? 'UPDATE_RESET_PASSWORD' : 'UPDATE', 'user', id, { ...b, password: undefined });
    res.json({ ok: true });
  }),
);

usersRouter.get(
  '/roles/permissions',
  ah(async (_req, res) => {
    const role = await prisma.role.findUniqueOrThrow({
      where: { name: 'employee' },
      include: { permissions: { include: { permission: true } } },
    });
    const granted = new Set(role.permissions.map((p) => p.permission.key));
    res.json(PERMISSIONS.map((p) => ({ key: p.key, description: p.description, group: p.group, employee: granted.has(p.key) })));
  }),
);

usersRouter.put(
  '/roles/employee/permissions',
  ah(async (req, res) => {
    const { keys } = parse(z.object({ keys: z.array(z.string()) }), req.body);
    const forbidden = ['users.manage', 'settings.manage'];
    const clean = keys.filter((k) => PERMISSIONS.some((p) => p.key === k) && !forbidden.includes(k));
    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'employee' } });
    const perms = await prisma.permission.findMany({ where: { key: { in: clean } } });
    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
      prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) }),
    ]);
    await audit(prisma, req.user!.id, 'UPDATE_PERMISSIONS', 'role', role.id, { keys: clean });
    res.json({ ok: true });
  }),
);

// ───────── الإعداد لأول مرة (نسخة سطح المكتب) — متاح فقط عندما لا يوجد أي مستخدم ─────────
authRouter.get(
  '/setup/status',
  ah(async (_req, res) => {
    res.json({ needsSetup: (await prisma.user.count()) === 0 });
  }),
);

const uname = zStr.min(3, 'اسم المستخدم 3 أحرف على الأقل').regex(/^[a-zA-Z0-9_.]+$/, 'اسم المستخدم بحروف إنجليزية وأرقام فقط');
authRouter.post(
  '/setup',
  ah(async (req, res) => {
    const b = parse(
      z.object({
        shopName: zStr.min(2, 'اكتب اسم المحل'),
        ownerName: zStr.min(2, 'اكتب اسم صاحب المحل'),
        ownerUsername: uname,
        ownerPassword: z.string().min(6, 'كلمة مرور المالك 6 أحرف على الأقل'),
        employeeName: zStr.optional(),
        employeeUsername: uname.optional().or(z.literal('')),
        employeePassword: z.string().optional(),
      }),
      req.body,
    );
    const withEmployee = !!b.employeeUsername;
    if (withEmployee && (!b.employeePassword || b.employeePassword.length < 6)) fail(400, 'كلمة مرور العامل 6 أحرف على الأقل');
    if (withEmployee && b.employeeUsername === b.ownerUsername) fail(400, 'اسم مستخدم العامل يجب أن يختلف عن المالك');
    const owner = await prisma.$transaction(async (tx) => {
      if ((await tx.user.count()) > 0) fail(409, 'تم إعداد النظام من قبل');
      const ownerRole = await tx.role.findUniqueOrThrow({ where: { name: 'owner' } });
      const empRole = await tx.role.findUniqueOrThrow({ where: { name: 'employee' } });
      const o = await tx.user.create({ data: { name: b.ownerName, username: b.ownerUsername, passwordHash: await bcrypt.hash(b.ownerPassword, 10), roleId: ownerRole.id, mustChangePassword: false } });
      if (withEmployee) {
        await tx.user.create({ data: { name: b.employeeName || 'العامل', username: b.employeeUsername!, passwordHash: await bcrypt.hash(b.employeePassword!, 10), roleId: empRole.id, discountLimitPercent: 5, mustChangePassword: false } });
      }
      await tx.setting.upsert({ where: { settingKey: 'shop_name' }, create: { settingKey: 'shop_name', settingValue: b.shopName }, update: { settingValue: b.shopName } });
      await audit(tx, o.id, 'SETUP', 'system', null, { shopName: b.shopName, employee: withEmployee });
      return o;
    });
    invalidateUserNames();
    await issueSession(req, res, owner.id);
    res.json({ ok: true });
  }),
);
