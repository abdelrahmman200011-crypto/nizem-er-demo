import { PrismaClient, Prisma } from '@prisma/client';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { z, ZodError } from 'zod';

export const prisma = new PrismaClient();
export type Tx = Prisma.TransactionClient;

/** تنفيذ عملية كاملة داخل معاملة قاعدة بيانات واحدة: إما تنجح كلها أو لا يُحفظ شيء */
export function inTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, { timeout: 20000, maxWait: 10000 });
}

export class AppError extends Error {
  constructor(public status: number, message: string, public code?: string, public data?: unknown) {
    super(message);
  }
}
export const fail = (status: number, message: string, code?: string, data?: unknown): never => {
  throw new AppError(status, message, code, data);
};

export const ah =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.message, code: err.code, data: err.data });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'حجم الملف أكبر من المسموح', code: 'TOO_LARGE' });
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return res.status(400).json({ error: `بيانات غير صحيحة: ${first.path.join('.')} — ${first.message}`, code: 'VALIDATION' });
  }
  if (err?.code === 'P2002') {
    const target = Array.isArray(err.meta?.target) ? err.meta.target.join(',') : String(err.meta?.target ?? '');
    const map: Record<string, string> = { sku: 'كود المنتج مستخدم من قبل', barcode: 'الباركود مستخدم لمنتج آخر', username: 'اسم المستخدم مستخدم من قبل', name: 'الاسم مستخدم من قبل' };
    const key = Object.keys(map).find((k) => target.includes(k));
    return res.status(409).json({ error: key ? map[key] : 'قيمة مكررة غير مسموحة', code: 'DUPLICATE' });
  }
  console.error(err);
  res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم، لم يتم حفظ العملية', code: 'SERVER' });
}

export const parse = <T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> => schema.parse(data);

// ───── أرقام ومال ─────
export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const r3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;
export const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
export const EPS = 0.004;

export const zMoney = z.coerce.number().finite().min(0);
export const zQty = z.coerce.number().finite().positive();
export const zId = z.coerce.number().int().positive();
export const zOptId = z.coerce.number().int().positive().optional().nullable();
export const zStr = z.string().trim();
export const zOptStr = z.string().trim().optional().nullable().transform((v) => (v ? v : null));

// ───── تواريخ (منطقة زمنية للمحل من TZ) ─────
export function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
export function endOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}
export function parseDate(s: unknown, fallback: Date): Date {
  if (typeof s !== 'string' || !s) return fallback;
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) return fallback;
  return new Date(y, m - 1, d);
}
/** ?from=YYYY-MM-DD&to=YYYY-MM-DD → نطاق شامل */
export function rangeFromQuery(q: any, defaultDays = 0) {
  const today = new Date();
  const fromDefault = new Date(today);
  fromDefault.setDate(today.getDate() - defaultDays);
  const from = startOfDay(parseDate(q.from, fromDefault));
  const to = endOfDay(parseDate(q.to, today));
  return { from, to };
}
export function dayKey(d: Date) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

// ───── ترقيم المستندات (فريد ومتسلسل داخل المعاملة) ─────
const PREFIX: Record<string, string> = {
  sale: 'INV',
  sale_return: 'SR',
  purchase: 'PO',
  purchase_return: 'PR',
};
export async function nextNumber(tx: Tx, name: keyof typeof PREFIX | string) {
  const c = await tx.counter.upsert({
    where: { name },
    create: { name, value: 1 },
    update: { value: { increment: 1 } },
  });
  return `${PREFIX[name] ?? name.toUpperCase()}-${String(c.value).padStart(6, '0')}`;
}

// ───── الإعدادات ─────
export const DEFAULT_SETTINGS: Record<string, string> = {
  shop_name: 'Nizem ER - محل المنظفات',
  shop_phone: '',
  shop_address: '',
  currency: 'EGP',
  currency_symbol: 'ج.م',
  tax_enabled: 'false',
  tax_rate: '14',
  allow_negative_stock: 'false',
  receipt_footer: 'شكرًا لزيارتكم',
  receipt_width_mm: '80',
  expiry_alert_days: '30',
  stagnant_days: '30',
  auto_backup_enabled: 'true',
  backup_retention: '30',
  auto_open_packs: 'true', // الكاشير يفتح كرتونة من المخزن لوحده لو المحل خلص
  daily_summary_hour: '', // ملخص آخر اليوم للمالك (الساعة 0-23، فاضي = مقفول)
};
export async function getSettings(tx: Tx | PrismaClient = prisma) {
  const rows = await tx.setting.findMany();
  const s: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const r of rows) s[r.settingKey] = r.settingValue;
  return s;
}
export const bool = (v: string | undefined) => v === 'true';

// ───── أسماء المستخدمين (مستخدمان فقط؛ ذاكرة مؤقتة بسيطة) ─────
let userNameCache: Map<number, string> | null = null;
export async function userNames(): Promise<Map<number, string>> {
  if (!userNameCache) {
    const users = await prisma.user.findMany({ select: { id: true, name: true } });
    userNameCache = new Map(users.map((u) => [u.id, u.name]));
  }
  return userNameCache;
}
export function invalidateUserNames() {
  userNameCache = null;
}
