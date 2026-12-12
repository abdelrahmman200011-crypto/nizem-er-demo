import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { prisma, fail } from './core.js';
import { deviceFromUA, reqContext } from './context.js';
import { onSessionRevoked } from './events.js';

export const PERMISSIONS: { key: string; description: string; group: string; employeeDefault: boolean }[] = [
  { key: 'dashboard.view', description: 'عرض لوحة التحكم', group: 'عام', employeeDefault: true },
  { key: 'sales.create', description: 'تنفيذ المبيعات', group: 'المبيعات', employeeDefault: true },
  { key: 'sales.view', description: 'عرض الفواتير', group: 'المبيعات', employeeDefault: true },
  { key: 'sales.discount', description: 'منح خصم في حدود النسبة المسموحة', group: 'المبيعات', employeeDefault: false },
  { key: 'sales.edit_price', description: 'تعديل سعر البيع داخل الفاتورة', group: 'المبيعات', employeeDefault: false },
  { key: 'sales.credit', description: 'البيع الآجل / الدفع الجزئي', group: 'المبيعات', employeeDefault: false },
  { key: 'sales.return', description: 'تسجيل مرتجع مبيعات', group: 'المبيعات', employeeDefault: true },
  { key: 'sales.void.request', description: 'طلب إلغاء فاتورة', group: 'المبيعات', employeeDefault: true },
  { key: 'sales.void', description: 'إلغاء فاتورة مباشرة واعتماد طلبات الإلغاء', group: 'المبيعات', employeeDefault: false },
  { key: 'products.view', description: 'عرض المنتجات والأسعار', group: 'المنتجات', employeeDefault: true },
  { key: 'products.manage', description: 'إضافة وتعديل المنتجات والأسعار', group: 'المنتجات', employeeDefault: false },
  { key: 'products.view_cost', description: 'عرض تكلفة الشراء', group: 'المنتجات', employeeDefault: false },
  { key: 'inventory.view', description: 'عرض المخزون وحركاته', group: 'المخزون', employeeDefault: true },
  { key: 'inventory.count', description: 'إجراء الجرد (مسح وعدّ الأصناف) — بدون اعتماد', group: 'المخزون', employeeDefault: true },
  { key: 'inventory.adjust', description: 'تسوية المخزون واعتماد الجرد', group: 'المخزون', employeeDefault: false },
  { key: 'inventory.transfer', description: 'نقل البضاعة بين المخزن والمحل وفتح الكراتين في المخزن', group: 'المخزون', employeeDefault: true },
  { key: 'inventory.negative', description: 'البيع بأكثر من المتاح (استثناء)', group: 'المخزون', employeeDefault: false },
  { key: 'purchases.manage', description: 'تسجيل المشتريات واستلام البضاعة', group: 'المشتريات', employeeDefault: false },
  { key: 'purchases.receive', description: 'استلام بضاعة المندوب (الأصناف والكميات بدون أسعار) — المالك يراجع ويأكد', group: 'المشتريات', employeeDefault: true },
  { key: 'suppliers.manage', description: 'إدارة الموردين ومدفوعاتهم', group: 'المشتريات', employeeDefault: false },
  { key: 'customers.view', description: 'عرض العملاء', group: 'العملاء', employeeDefault: true },
  { key: 'customers.manage', description: 'إضافة وتعديل العملاء', group: 'العملاء', employeeDefault: false },
  { key: 'customers.debts', description: 'عرض ديون العملاء وكشوف الحساب', group: 'العملاء', employeeDefault: false },
  { key: 'customers.collect', description: 'تحصيل ديون العملاء', group: 'العملاء', employeeDefault: false },
  { key: 'expenses.create', description: 'تسجيل المصروفات', group: 'الخزينة', employeeDefault: false },
  { key: 'expenses.view', description: 'عرض المصروفات', group: 'الخزينة', employeeDefault: false },
  { key: 'cashbox.view', description: 'عرض أرصدة الخزينة', group: 'الخزينة', employeeDefault: false },
  { key: 'cashbox.manage', description: 'سحوبات وإيداعات وتحويلات الخزينة', group: 'الخزينة', employeeDefault: false },
  { key: 'shifts.manage', description: 'إغلاق اليوم ومطابقة النقدية', group: 'الخزينة', employeeDefault: false },
  { key: 'reports.financial', description: 'عرض التقارير المالية', group: 'التقارير', employeeDefault: false },
  { key: 'profit.view', description: 'عرض الأرباح', group: 'التقارير', employeeDefault: false },
  { key: 'users.manage', description: 'إدارة المستخدمين والصلاحيات', group: 'النظام', employeeDefault: false },
  { key: 'settings.manage', description: 'الإعدادات والنسخ الاحتياطي', group: 'النظام', employeeDefault: false },
  { key: 'audit.view', description: 'عرض سجل العمليات', group: 'النظام', employeeDefault: false },
];

export interface AuthUser {
  id: number;
  name: string;
  username: string;
  role: string;
  roleName: string;
  isOwner: boolean;
  discountLimitPercent: number;
  mustChangePassword: boolean;
  permissions: Set<string>;
  seenTips: string[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionId?: string;
    }
  }
}

const SECRET = () => process.env.JWT_SECRET || 'dev-secret';
export const COOKIE = 'nizem_session';
const MAX_AGE_HOURS = 12; // الجلسة العادية (اللابتوب)
const REMEMBER_DAYS = 30; // «تذكرني على هذا الجهاز» (الموبايل الشخصي)

export interface SessionInfo {
  remember?: boolean;
  deviceName?: string;
}

/** ينشئ جلسة مسجّلة في قاعدة البيانات لهذا الجهاز ويضع رمزها في كوكي httpOnly */
export async function issueSession(req: Request, res: Response, userId: number, info: SessionInfo = {}) {
  const ms = info.remember ? REMEMBER_DAYS * 86400000 : MAX_AGE_HOURS * 3600000;
  const ua = String(req.get('user-agent') ?? '').slice(0, 300);
  const deviceName = (info.deviceName?.trim() || deviceFromUA(ua)).slice(0, 60);
  const session = await prisma.userSession.create({
    data: { id: randomBytes(24).toString('base64url'), userId, deviceName, userAgent: ua || null, ip: req.ip ?? null, expiresAt: new Date(Date.now() + ms) },
  });
  const token = jwt.sign({ uid: userId, sid: session.id }, SECRET(), { expiresIn: Math.floor(ms / 1000) });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    // https مباشرة أو عبر Tailscale (.ts.net) → كوكي آمن لا يُرسل إلا عبر https
    secure: process.env.COOKIE_SECURE === 'true' || req.secure || /\.ts\.net(:\d+)?$/i.test(String(req.get('x-forwarded-host') ?? req.get('host') ?? '')),
    maxAge: ms,
    path: '/',
  });
  return session;
}

/** إنهاء جلسات (تسجيل خروج جهاز أو أكثر) — يغلق أيضًا قنوات التحديث الحي المفتوحة لها */
export async function revokeSessions(where: { id?: string; userId?: number; exceptId?: string }, byUserId?: number) {
  const rows = await prisma.userSession.findMany({
    where: { revokedAt: null, ...(where.id ? { id: where.id } : {}), ...(where.userId ? { userId: where.userId } : {}), ...(where.exceptId ? { NOT: { id: where.exceptId } } : {}) },
    select: { id: true },
  });
  if (!rows.length) return 0;
  const ids = rows.map((r) => r.id);
  await prisma.userSession.updateMany({ where: { id: { in: ids } }, data: { revokedAt: new Date(), revokedBy: byUserId ?? null } });
  for (const id of ids) onSessionRevoked(id);
  return ids.length;
}

export async function loadAuthUser(userId: number): Promise<AuthUser | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    include: { role: { include: { permissions: { include: { permission: true } } } } },
  });
  if (!u || !u.isActive) return null;
  const isOwner = u.role.name === 'owner';
  const permissions = new Set<string>(
    isOwner ? PERMISSIONS.map((p) => p.key) : u.role.permissions.map((rp) => rp.permission.key),
  );
  return {
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role.name,
    roleName: u.role.displayName,
    isOwner,
    discountLimitPercent: isOwner ? 100 : u.discountLimitPercent,
    mustChangePassword: u.mustChangePassword,
    permissions,
    seenTips: (() => {
      try {
        const t = JSON.parse(u.seenTips ?? '[]');
        return Array.isArray(t) ? t.map(String) : [];
      } catch {
        return [];
      }
    })(),
  };
}

const lastSeenWrites = new Map<string, number>();

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[COOKIE];
    if (!token) return next(fail(401, 'يجب تسجيل الدخول', 'UNAUTHENTICATED'));
    let payload: any;
    try {
      payload = jwt.verify(token, SECRET());
    } catch {
      return next(fail(401, 'انتهت الجلسة، سجّل الدخول من جديد', 'UNAUTHENTICATED'));
    }
    // كل جلسة لازم تكون مسجّلة وغير منتهية وغير مُلغاة (الرموز القديمة بدون جلسة تُرفض)
    const sid = typeof payload.sid === 'string' ? payload.sid : '';
    const session = sid ? await prisma.userSession.findUnique({ where: { id: sid } }) : null;
    if (!session || session.userId !== Number(payload.uid) || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      return next(fail(401, 'انتهت الجلسة، سجّل الدخول من جديد', 'UNAUTHENTICATED'));
    }
    const user = await loadAuthUser(session.userId);
    if (!user) return next(fail(401, 'الحساب غير مفعّل', 'UNAUTHENTICATED'));
    if (user.mustChangePassword && !/\/api\/auth\/(me|change-password|logout)/.test(req.originalUrl)) {
      return next(fail(403, 'يجب تغيير كلمة المرور أولًا', 'MUST_CHANGE_PASSWORD'));
    }
    const now = Date.now();
    if (now - (lastSeenWrites.get(sid) ?? 0) > 60000) {
      lastSeenWrites.set(sid, now);
      await prisma.userSession.update({ where: { id: sid }, data: { lastSeenAt: new Date(now), ip: req.ip ?? session.ip } });
    }
    req.user = user;
    req.sessionId = sid;
    reqContext.run({ sessionId: sid, device: session.deviceName, ip: req.ip }, next);
  } catch (e) {
    next(e);
  }
}

export const can = (req: Request, perm: string) => !!req.user?.permissions.has(perm);

/** يتحقق أن المستخدم يملك صلاحية واحدة على الأقل من القائمة */
export const requirePerm =
  (...perms: string[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (perms.some((p) => can(req, p))) return next();
    next(fail(403, 'ليس لديك صلاحية لهذه العملية', 'FORBIDDEN'));
  };

export const assertPerm = (req: Request, perm: string, msg = 'ليس لديك صلاحية لهذه العملية') => {
  if (!can(req, perm)) fail(403, msg, 'FORBIDDEN');
};
