// التحديث الحي (Server-Sent Events): الخادم يبلّغ الأجهزة المتصلة أن بيانات معيّنة تغيّرت،
// والجهاز يعيد طلب الأرقام بنفسه بصلاحياته — فلا تمر أي بيانات عبر هذه القناة، فقط أسماء المواضيع.
import type { Request, Response, NextFunction } from 'express';
import type { AuthUser } from './auth.js';

type Topic = 'sales' | 'stock' | 'purchases' | 'cash' | 'customers' | 'notifications' | 'system';

// أي مسار يؤثر على أي مواضيع (بيع واحد يغيّر المبيعات والمخزون والخزينة وديون العميل)
const SEGMENT_TOPICS: Record<string, Topic[]> = {
  sales: ['sales', 'stock', 'cash', 'customers', 'notifications'],
  approvals: ['sales', 'stock', 'cash', 'customers', 'notifications'],
  products: ['stock', 'notifications'],
  stock: ['stock', 'notifications'], // النقل بين المخزن والمحل
  'invoice-scans': ['purchases'],
  ai: ['system'],
  categories: ['stock'],
  units: ['stock'],
  'stock-counts': ['stock', 'notifications'],
  'product-images': ['stock'],
  purchases: ['purchases', 'stock', 'cash', 'notifications'],
  suppliers: ['purchases', 'cash'],
  'suppliers-prices': ['purchases'],
  customers: ['customers', 'cash'],
  cash: ['cash'],
  cashboxes: ['cash'],
  expenses: ['cash'],
  'expense-categories': ['cash'],
  'payment-methods': ['cash'],
  notifications: ['notifications'],
  settings: ['system'],
  users: ['system'],
  roles: ['system'],
  backups: ['system'],
};

// من يحق له معرفة أن الموضوع تغيّر (العامل لا يُبلَّغ بحركات الخزينة والمشتريات)
const TOPIC_PERMS: Record<Topic, string[] | null> = {
  sales: ['sales.view', 'sales.create'],
  stock: ['products.view', 'inventory.view'],
  purchases: ['purchases.manage', 'suppliers.manage'],
  cash: ['cashbox.view', 'reports.financial', 'expenses.view'],
  customers: ['customers.view'],
  notifications: null,
  system: ['settings.manage', 'users.manage'],
};

interface Client {
  res: Response;
  user: AuthUser;
  sessionId?: string;
  since: number;
}

const clients = new Set<Client>();
const MAX_PER_USER = 6;

const allowed = (u: AuthUser, t: Topic) => {
  const p = TOPIC_PERMS[t];
  return !p || p.some((k) => u.permissions.has(k));
};

export function broadcast(topics: Topic[]) {
  for (const c of clients) {
    const mine = topics.filter((t) => allowed(c.user, t));
    if (mine.length) c.res.write(`event: change\ndata: ${JSON.stringify({ topics: mine, at: Date.now() })}\n\n`);
  }
}

/** GET /api/events — قناة مفتوحة لكل جهاز */
export function eventsHandler(req: Request, res: Response) {
  const user = req.user!;
  // حد أقصى للقنوات لكل مستخدم: الأقدم تُغلق
  const mine = [...clients].filter((c) => c.user.id === user.id).sort((a, b) => a.since - b.since);
  while (mine.length >= MAX_PER_USER) {
    const old = mine.shift()!;
    clients.delete(old);
    old.res.end();
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // يمنع البروكسي من تجميع الرسائل
  });
  res.write(`retry: 5000\nevent: hello\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`);
  const client: Client = { res, user, sessionId: req.sessionId, since: Date.now() };
  clients.add(client);
  const ping = setInterval(() => res.write(`: ping\n\n`), 25000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(client);
  });
}

/** بعد أي عملية كتابة ناجحة على الـ API نبلّغ الأجهزة */
export function changeNotifier(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const seg = req.path.split('/').filter(Boolean)[0] ?? '';
  const topics = SEGMENT_TOPICS[seg];
  if (topics) {
    res.on('finish', () => {
      if (res.statusCode < 400) broadcast(topics);
    });
  }
  next();
}

/** عند إنهاء جلسة: نغلق قنواتها فورًا */
export function onSessionRevoked(sessionId: string) {
  for (const c of clients) {
    if (c.sessionId === sessionId) {
      clients.delete(c);
      c.res.write(`event: revoked\ndata: {}\n\n`);
      c.res.end();
    }
  }
}

export const liveClientsCount = () => clients.size;

/** بعد استعادة نسخة احتياطية: كل القنوات تُغلق (كل الجلسات القديمة انتهت) */
export function closeAllLiveClients() {
  for (const c of clients) {
    c.res.write(`event: revoked\ndata: {}\n\n`);
    c.res.end();
  }
  clients.clear();
}
