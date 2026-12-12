// قراءة فاتورة المندوب بالصورة + إعدادات الذكاء الاصطناعي
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma, ah, fail, parse, zId, zOptId } from '../lib/core.js';
import { can, requirePerm } from '../lib/auth.js';
import { audit } from '../lib/ledger.js';
import { imagesDir } from '../lib/images.js';
import { AiError, aiConfig, DEFAULT_MODEL, listModels, MAX_PAGES, PROVIDERS, Provider, readInvoice, saveAiConfig } from '../lib/ai.js';
import { analyzeInvoice } from '../lib/invoiceRead.js';

export const scansRouter = Router();

export const invoiceImagesDir = () => {
  const d = path.resolve(process.env.INVOICE_IMAGES_DIR || path.join(path.dirname(imagesDir()), 'invoice-images'));
  fs.mkdirSync(d, { recursive: true });
  return d;
};

const last4 = (k: string | null) => (k ? `••••${k.slice(-4)}` : null);

// ───────── الإعدادات ─────────
scansRouter.get(
  '/ai/settings',
  requirePerm('settings.manage'),
  ah(async (_req, res) => {
    const c = await aiConfig();
    const since = new Date();
    since.setDate(1);
    since.setHours(0, 0, 0, 0);
    const usage = await prisma.invoiceScan.groupBy({ by: ['provider', 'status'], where: { createdAt: { gte: since } }, _count: { _all: true } });
    res.json({
      provider: c.provider,
      models: c.models,
      defaults: DEFAULT_MODEL,
      maxPages: MAX_PAGES,
      keys: { gemini: { set: !!c.keys.gemini, hint: last4(c.keys.gemini) }, groq: { set: !!c.keys.groq, hint: last4(c.keys.groq) } }, // المفتاح نفسه لا يُرسل أبدًا
      usageThisMonth: usage.map((u) => ({ provider: u.provider, status: u.status, count: u._count._all })),
    });
  }),
);

scansRouter.put(
  '/ai/settings',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    const b = parse(
      z.object({
        provider: z.enum(['gemini', 'groq']).optional(),
        geminiKey: z.string().max(300).nullable().optional(),
        groqKey: z.string().max(300).nullable().optional(),
        geminiModel: z.string().max(120).nullable().optional(),
        groqModel: z.string().max(120).nullable().optional(),
      }),
      req.body,
    );
    const keys: any = {};
    if (b.geminiKey !== undefined) keys.gemini = b.geminiKey;
    if (b.groqKey !== undefined) keys.groq = b.groqKey;
    const models: any = {};
    if (b.geminiModel !== undefined) models.gemini = b.geminiModel;
    if (b.groqModel !== undefined) models.groq = b.groqModel;
    await saveAiConfig({ provider: b.provider, keys, models });
    // سجل العمليات بدون المفتاح
    await audit(prisma, req.user!.id, 'UPDATE', 'ai_settings', null, { provider: b.provider, geminiKey: b.geminiKey === undefined ? undefined : b.geminiKey ? 'changed' : 'removed', groqKey: b.groqKey === undefined ? undefined : b.groqKey ? 'changed' : 'removed', models });
    res.json({ ok: true });
  }),
);

/** اختبار المفتاح: يجيب الموديلات من المزود نفسه ويقترح الأنسب */
scansRouter.post(
  '/ai/test',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ provider: z.enum(['gemini', 'groq']), key: z.string().max(300).optional() }), req.body);
    const key = b.key?.trim() || (await aiConfig()).keys[b.provider];
    if (!key) fail(400, 'اكتب المفتاح الأول');
    try {
      res.json({ ok: true, ...(await listModels(b.provider, key!)) });
    } catch (e) {
      if (e instanceof AiError) return res.status(e.status).json({ error: e.message, code: e.code });
      throw e;
    }
  }),
);

// ───────── قراءة الفاتورة ─────────
scansRouter.post(
  '/invoice-scans',
  requirePerm('purchases.manage', 'purchases.receive'),
  ah(async (req, res) => {
    const b = parse(z.object({ supplierId: zOptId, pages: z.array(z.string().min(100).max(8_000_000)).min(1, 'صوّر الفاتورة').max(6), provider: z.enum(['gemini', 'groq']).optional() }), req.body);
    if (b.supplierId && !(await prisma.supplier.findUnique({ where: { id: b.supplierId } }))) fail(404, 'المورد غير موجود');
    // حفظ الصور (JPEG/PNG/WEBP فقط)
    const dir = invoiceImagesDir();
    const files: string[] = [];
    const pages: string[] = [];
    for (const p of b.pages) {
      const b64 = p.replace(/^data:image\/\w+;base64,/, '');
      const buf = Buffer.from(b64, 'base64');
      const isJpg = buf[0] === 0xff && buf[1] === 0xd8;
      const isPng = buf[0] === 0x89 && buf[1] === 0x50;
      const isWebp = buf.subarray(8, 12).toString() === 'WEBP';
      if (!isJpg && !isPng && !isWebp) fail(400, 'الملف ليس صورة صالحة');
      const name = `inv-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${isJpg ? 'jpg' : isPng ? 'png' : 'webp'}`;
      fs.writeFileSync(path.join(dir, name), buf);
      files.push(name);
      pages.push(buf.toString('base64'));
    }
    const scan = await prisma.invoiceScan.create({ data: { status: 'PROCESSING', supplierId: b.supplierId ?? null, pages: JSON.stringify(files), userId: req.user!.id } });
    try {
      const r = await readInvoice(pages, { provider: b.provider as Provider | undefined });
      const result = await analyzeInvoice(r.json, { supplierId: b.supplierId ?? null });
      await prisma.invoiceScan.update({ where: { id: scan.id }, data: { status: 'DONE', provider: r.provider, model: r.model, ms: r.ms, raw: r.text.slice(0, 200_000), result: JSON.stringify(result), supplierId: result.supplierId } });
      await audit(prisma, req.user!.id, 'READ', 'invoice_scan', scan.id, { provider: r.provider, model: r.model, ms: r.ms, ...result.summary });
      const out: any = { scanId: scan.id, provider: r.provider, model: r.model, ms: r.ms, pages: files.length, ...result };
      if (!can(req, 'purchases.manage')) {
        // العامل ما يشوفش أسعار الشراء: نشيل الأسعار والإجماليات والتنبيهات اللي فيها أسعار
        out.lines = result.lines.map((l: any) => ({ ...l, unitPrice: null, lineTotal: null, lastPieceCost: null, issues: l.issues.filter((x: string) => !/سعر|السعر|الإجمالي|تكلفة|×/.test(x)) }));
        out.totals = null;
        out.warnings = result.warnings.filter((w: string) => !/مجموع|إجمالي/.test(w));
      }
      res.json(out);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await prisma.invoiceScan.update({ where: { id: scan.id }, data: { status: 'FAILED', error: msg.slice(0, 1000) } });
      if (e instanceof AiError) return res.status(e.status).json({ error: e.message, code: e.code, data: { scanId: scan.id } });
      throw e;
    }
  }),
);

scansRouter.get(
  '/invoice-scans/:id',
  requirePerm('purchases.manage'),
  ah(async (req, res) => {
    const s = await prisma.invoiceScan.findUnique({ where: { id: parse(zId, req.params.id) } });
    if (!s) return fail(404, 'القراءة غير موجودة');
    res.json({ id: s.id, status: s.status, provider: s.provider, model: s.model, ms: s.ms, error: s.error, purchaseId: s.purchaseId, pages: JSON.parse(s.pages).length, createdAt: s.createdAt, result: s.result ? JSON.parse(s.result) : null });
  }),
);

/** صورة صفحة من الفاتورة الأصلية (للمقارنة أثناء المراجعة، ومن صفحة فاتورة الشراء بعدها) */
scansRouter.get(
  '/invoice-scans/:id/page/:n',
  requirePerm('purchases.manage', 'purchases.receive'),
  ah(async (req, res) => {
    const s = await prisma.invoiceScan.findUnique({ where: { id: parse(zId, req.params.id) } });
    if (!s) return fail(404, 'القراءة غير موجودة');
    const files: string[] = JSON.parse(s.pages);
    const f = files[Number(req.params.n)];
    if (!f || !/^inv-[\w-]+\.(jpg|png|webp)$/.test(f)) return fail(404, 'الصفحة غير موجودة');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(f, { root: invoiceImagesDir(), dotfiles: 'deny' });
  }),
);

export { PROVIDERS };
