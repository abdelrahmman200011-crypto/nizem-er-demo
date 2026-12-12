import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { errorHandler } from './lib/core.js';
import { requireAuth } from './lib/auth.js';
import { authRouter, usersRouter } from './routes/auth.js';
import { productsRouter } from './routes/products.js';
import { salesRouter } from './routes/sales.js';
import { purchasesRouter } from './routes/purchases.js';
import { moneyRouter } from './routes/money.js';
import { reportsRouter } from './routes/reports.js';
import { systemRouter } from './routes/system.js';
import { imagesRouter } from './routes/images.js';
import { mobileRouter } from './routes/mobile.js';
import { scansRouter } from './routes/scans.js';
import { ownerRouter } from './routes/owner.js';
import { rateLimit, sameOriginOnly, securityHeaders } from './lib/security.js';
import { eventsHandler, changeNotifier } from './lib/events.js';

export function createApp(opts: { clientDist?: string } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // نثق في عنوان العميل الذي يمرّره بروكسي على نفس الجهاز فقط (Tailscale/Caddy/Nginx) — لا يمكن تزويره من الشبكة
  app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback');
  app.use(securityHeaders);
  // استعادة النسخة الاحتياطية ترفع ملفًا كبيرًا؛ باقي الطلبات صغيرة
  app.use('/api/backups/restore', express.json({ limit: '100mb' }));
  app.use('/api/invoice-scans', express.json({ limit: '16mb' })); // صفحات الفاتورة (صور مصغّرة)
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  // ردود الـ API لا تُخزَّن مؤقتًا أبدًا: الأرقام يجب أن تكون حية دائمًا
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', sameOriginOnly);
  app.use('/api/auth/login', rateLimit({ name: 'login', windowMs: 60_000, max: 10, message: 'محاولات دخول كثيرة من هذا الجهاز، انتظر دقيقة' }));
  app.use('/api', rateLimit({ name: 'api', windowMs: 60_000, max: 600, skipLoopback: true }));
  app.get('/api/health', (_req, res) => res.json({ ok: true, time: new Date(), version: process.env.APP_VERSION ?? 'web' }));
  app.use('/api', authRouter); // الدخول/الخروج عامة؛ /auth/me و change-password تتحقق بنفسها
  app.use('/api', requireAuth); // كل ما بعده يتطلب جلسة صالحة
  app.get('/api/events', eventsHandler); // التحديث الحي
  app.use('/api', changeNotifier);
  app.use('/api', imagesRouter);
  app.use('/api', usersRouter);
  app.use('/api', productsRouter);
  app.use('/api', salesRouter);
  app.use('/api', purchasesRouter);
  app.use('/api', scansRouter);
  app.use('/api', moneyRouter);
  app.use('/api', reportsRouter);
  app.use('/api', ownerRouter);
  app.use('/api', mobileRouter);
  app.use('/api', systemRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'المسار غير موجود' }));
  app.use(errorHandler);

  // تقديم الواجهة المبنية (client/dist) في وضع التشغيل
  const dist = opts.clientDist ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  if (fs.existsSync(dist)) {
    app.use(
      express.static(dist, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, file) => {
          const base = path.basename(file);
          // عامل الخدمة والـ manifest يجب أن يُفحصا دائمًا حتى تصل التحديثات للموبايل
          if (base === 'sw.js' || base === 'manifest.webmanifest') res.setHeader('Cache-Control', 'no-cache');
          if (base === 'manifest.webmanifest') res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          // ملفات البناء أسماؤها تتغير مع كل إصدار
          else if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'));
    });
  }
  return app;
}
