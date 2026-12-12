// حماية الـ API عند فتحه من الموبايل أو الإنترنت: حد للطلبات، منع الطلبات من مواقع أخرى، وترويسات أمان.
import type { Request, Response, NextFunction } from 'express';

const isLoopback = (ip = '') => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/** حد بسيط لعدد الطلبات في نافذة زمنية لكل عنوان (في الذاكرة — يكفي لمحل واحد) */
export function rateLimit(opts: { windowMs: number; max: number; name: string; skipLoopback?: boolean; message?: string }) {
  const hits = new Map<string, { count: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, opts.windowMs).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip ?? '';
    if (opts.skipLoopback && isLoopback(ip)) return next();
    const now = Date.now();
    let h = hits.get(ip);
    if (!h || h.reset <= now) {
      h = { count: 0, reset: now + opts.windowMs };
      hits.set(ip, h);
    }
    h.count++;
    if (h.count > opts.max) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return res.status(429).json({ error: opts.message ?? 'طلبات كثيرة جدًا في وقت قصير، انتظر قليلًا ثم حاول مرة أخرى', code: 'RATE_LIMITED' });
    }
    next();
  };
}

/** يرفض أي طلب تعديل قادم من صفحة موقع آخر (حماية CSRF مع كوكي الجلسة) */
export function sameOriginOnly(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.get('origin');
  const site = req.get('sec-fetch-site');
  let ok = true;
  if (site === 'cross-site' || site === 'same-site') ok = false;
  else if (site === 'same-origin') ok = true; // يحدده المتصفح نفسه ولا تستطيع صفحة أخرى تزويره
  else if (origin && origin !== 'null') {
    // خلف بروكسي (Tailscale) قد يصل Host الأصلي في Host أو في X-Forwarded-Host
    try {
      const o = new URL(origin).host;
      ok = [req.get('host'), req.get('x-forwarded-host')].filter(Boolean).includes(o);
    } catch {
      ok = false;
    }
  } else if (origin === 'null') ok = false;
  if (!ok) return res.status(403).json({ error: 'تم رفض الطلب لأنه صادر من موقع آخر', code: 'BAD_ORIGIN' });
  next();
}

// سياسة المحتوى: كل الملفات من نفس الخادم فقط. الكاميرا مسموحة لنفس الموقع (ماسح الباركود).
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'", // WebAssembly فقط (قارئ الباركود) — لا يسمح بـ eval
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}
