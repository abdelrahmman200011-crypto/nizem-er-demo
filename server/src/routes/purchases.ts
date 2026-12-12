import { Router } from 'express';
import { z } from 'zod';
import { prisma, ah, fail, parse, inTx, Tx, zStr, zOptStr, zMoney, zQty, zId, zOptId, nextNumber, r2, r3, r4, EPS, userNames, rangeFromQuery } from '../lib/core.js';
import { requireAuth, requirePerm, can } from '../lib/auth.js';
import { rememberLines } from '../lib/invoiceRead.js';
import { audit, stockIn, stockOut, cashTx, supplierTx, supplierBalance, methodToCashbox } from '../lib/ledger.js';

export const purchasesRouter = Router();

// ═════════ الموردون ═════════
purchasesRouter.get(
  '/suppliers',
  requirePerm('suppliers.manage', 'purchases.manage'),
  ah(async (_req, res) => {
    const suppliers = await prisma.supplier.findMany({ orderBy: { name: 'asc' } });
    const sums = await prisma.supplierTransaction.groupBy({ by: ['supplierId'], _sum: { amount: true } });
    const smap = new Map(sums.map((s) => [s.supplierId, r2(s._sum.amount ?? 0)]));
    const last = await prisma.purchase.groupBy({ by: ['supplierId'], where: { status: 'RECEIVED' }, _max: { receivedAt: true }, _sum: { total: true } });
    const lmap = new Map(last.map((l) => [l.supplierId, l]));
    res.json(
      suppliers.map((s) => ({
        ...s,
        balance: smap.get(s.id) ?? 0,
        lastPurchaseAt: lmap.get(s.id)?._max.receivedAt ?? null,
        totalPurchases: r2(lmap.get(s.id)?._sum.total ?? 0),
      })),
    );
  }),
);

/** أسماء الموردين فقط (للعامل اللي بيستلم البضاعة — من غير أرصدة ولا مبالغ) */
purchasesRouter.get(
  '/suppliers/names',
  requirePerm('purchases.receive', 'purchases.manage', 'suppliers.manage'),
  ah(async (_req, res) => {
    res.json(await prisma.supplier.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, isActive: true } }));
  }),
);

const supplierBody = z.object({ name: zStr.min(2), phone: zOptStr, address: zOptStr, notes: zOptStr, isActive: z.boolean().default(true) });

purchasesRouter.post(
  '/suppliers',
  requirePerm('suppliers.manage'),
  ah(async (req, res) => {
    const b = parse(supplierBody.extend({ openingBalance: zMoney.default(0) }), req.body);
    const s = await inTx(async (tx) => {
      const { openingBalance, ...data } = b;
      const s = await tx.supplier.create({ data });
      if (openingBalance > 0) await supplierTx(tx, { supplierId: s.id, type: 'OPENING', amount: openingBalance, userId: req.user!.id, note: 'رصيد افتتاحي' });
      await audit(tx, req.user!.id, 'CREATE', 'supplier', s.id, b);
      return s;
    });
    res.json({ id: s.id });
  }),
);

purchasesRouter.put(
  '/suppliers/:id',
  requirePerm('suppliers.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(supplierBody, req.body);
    await prisma.supplier.update({ where: { id }, data: b });
    await audit(prisma, req.user!.id, 'UPDATE', 'supplier', id, b);
    res.json({ ok: true });
  }),
);

const TYPE_AR: Record<string, string> = { OPENING: 'رصيد افتتاحي', PURCHASE: 'فاتورة مشتريات', PAYMENT: 'سداد', RETURN: 'مرتجع مشتريات', REFUND: 'استرداد نقدي' };

purchasesRouter.get(
  '/suppliers/:id/statement',
  requirePerm('suppliers.manage', 'purchases.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const supplier = await prisma.supplier.findUnique({ where: { id } });
    if (!supplier) fail(404, 'المورد غير موجود');
    const names = await userNames();
    const txs = await prisma.supplierTransaction.findMany({ where: { supplierId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    let running = 0;
    const rows = txs.map((t) => {
      running = r2(running + t.amount);
      return { id: t.id, type: t.type, typeName: TYPE_AR[t.type] ?? t.type, debit: t.amount > 0 ? t.amount : 0, credit: t.amount < 0 ? -t.amount : 0, balance: running, note: t.note, referenceType: t.referenceType, referenceId: t.referenceId, userName: t.userId ? names.get(t.userId) : null, createdAt: t.createdAt };
    });
    const purchases = await prisma.purchase.findMany({ where: { supplierId: id }, orderBy: { id: 'desc' }, take: 100 });
    res.json({ supplier, balance: running, rows, purchases });
  }),
);

purchasesRouter.post(
  '/suppliers/:id/payments',
  requirePerm('suppliers.manage'),
  ah(async (req, res) => {
    const supplierId = parse(zId, req.params.id);
    const b = parse(z.object({ amount: zMoney.refine((n) => n > 0, 'المبلغ مطلوب'), paymentMethodId: zId, purchaseId: zOptId, note: zOptStr }), req.body);
    const r = await inTx(async (tx) => {
      const bal = await supplierBalance(tx, supplierId);
      if (b.amount > bal + EPS) fail(400, `المبلغ أكبر من المستحق للمورد (${bal})`);
      return paySupplier(tx, { supplierId, amount: b.amount, paymentMethodId: b.paymentMethodId, purchaseId: b.purchaseId ?? null, note: b.note, userId: req.user!.id });
    });
    res.json(r);
  }),
);

async function paySupplier(tx: Tx, p: { supplierId: number; amount: number; paymentMethodId: number; purchaseId: number | null; note?: string | null; userId: number }) {
  const m = await methodToCashbox(tx, p.paymentMethodId);
  const pay = await tx.supplierPayment.create({
    data: { supplierId: p.supplierId, purchaseId: p.purchaseId, amount: r2(p.amount), paymentMethodId: m.id, cashboxId: m.cashboxId, userId: p.userId, note: p.note },
  });
  // سداد المورد ليس مصروفًا جديدًا: يخرج من الخزينة ويقلل المستحق فقط
  await cashTx(tx, { cashboxId: m.cashboxId, type: 'SUPPLIER_PAYMENT', amount: -p.amount, refType: 'supplier_payment', refId: pay.id, userId: p.userId, note: p.note ?? undefined });
  await supplierTx(tx, { supplierId: p.supplierId, type: 'PAYMENT', amount: -p.amount, refType: 'supplier_payment', refId: pay.id, userId: p.userId, note: p.note ?? 'سداد' });
  if (p.purchaseId) await tx.purchase.update({ where: { id: p.purchaseId }, data: { paid: { increment: r2(p.amount) } } });
  await audit(tx, p.userId, 'CREATE', 'supplier_payment', pay.id, { supplierId: p.supplierId, amount: p.amount });
  return { id: pay.id };
}

// ───────── مقارنة أسعار الموردين ─────────
purchasesRouter.get(
  '/suppliers-prices/comparison',
  requirePerm('suppliers.manage', 'purchases.manage'),
  ah(async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const prices = await prisma.supplierProductPrice.findMany({
      where: q ? { product: { name: { contains: q } } } : {},
      include: { product: { select: { id: true, name: true, sku: true } }, supplier: { select: { id: true, name: true } } },
      orderBy: { recordedAt: 'asc' },
    });
    // آخر سعر لكل (منتج، مورد)
    const latest = new Map<string, (typeof prices)[number]>();
    const history = new Map<string, number>();
    for (const p of prices) {
      const k = `${p.productId}:${p.supplierId}`;
      latest.set(k, p);
      history.set(k, (history.get(k) ?? 0) + 1);
    }
    const suppliers = new Map<number, string>();
    const products = new Map<number, any>();
    for (const [k, p] of latest) {
      suppliers.set(p.supplier.id, p.supplier.name);
      if (!products.has(p.productId)) products.set(p.productId, { productId: p.productId, productName: p.product.name, sku: p.product.sku, prices: {} as any });
      products.get(p.productId).prices[p.supplierId] = { price: p.price, recordedAt: p.recordedAt, source: p.source, notes: p.notes, count: history.get(k) };
    }
    const rows = [...products.values()].map((r) => {
      const vals = Object.entries(r.prices as Record<string, any>);
      const min = vals.reduce((m, [, v]) => (v.price < m ? v.price : m), Infinity);
      const minSuppliers = vals.filter(([, v]) => Math.abs(v.price - min) < EPS).map(([sid]) => Number(sid));
      return { ...r, minPrice: min, minSupplierIds: minSuppliers };
    });
    rows.sort((a, b) => a.productName.localeCompare(b.productName, 'ar'));
    res.json({ suppliers: [...suppliers].map(([id, name]) => ({ id, name })), rows });
  }),
);

purchasesRouter.post(
  '/suppliers-prices',
  requirePerm('suppliers.manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ supplierId: zId, productId: zId, price: zMoney, notes: zOptStr }), req.body);
    const r = await prisma.supplierProductPrice.create({ data: { ...b, source: 'QUOTE' } });
    await audit(prisma, req.user!.id, 'CREATE', 'supplier_price', r.id, b);
    res.json({ id: r.id });
  }),
);

// ───────── ذاكرة المورد: آخر مرة جاب المنتج ده بأنهي عبوة وبكام ─────────
purchasesRouter.get(
  '/suppliers/:id/last-items',
  requirePerm('purchases.manage', 'purchases.receive'),
  ah(async (req: any, res) => {
    const supplierId = parse(zId, req.params.id);
    const rows = await prisma.purchaseItem.findMany({
      where: { purchase: { supplierId, status: 'RECEIVED' } },
      orderBy: { id: 'desc' },
      take: 2000,
      select: { productId: true, packSize: true, packName: true, packs: true, quantity: true, unitCost: true, lineTotal: true, toWarehousePacks: true, whPackSize: true, purchase: { select: { receivedAt: true } } },
    });
    const out: Record<number, any> = {};
    for (const r of rows) {
      if (out[r.productId]) continue;
      out[r.productId] = {
        packSize: r.packSize,
        packName: r.packName,
        unitCost: r.packSize ? r2(r.lineTotal / (r.packs || 1)) : r.unitCost, // سعر الكرتونة أو القطعة كما كُتب
        pieceCost: r.unitCost,
        toWarehouse: (() => {
          const wp = r.toWarehousePacks * (r.whPackSize ?? r.packSize ?? 1);
          return wp >= r.quantity - 1e-6 && wp > 0 ? 'all' : wp > 0 ? 'some' : 'none';
        })(),
        whPackSize: r.whPackSize,
        at: r.purchase.receivedAt,
      };
    }
    if (!can(req, 'purchases.manage')) for (const k of Object.keys(out)) delete out[k as any].unitCost, delete out[k as any].pieceCost; // العامل ما يشوفش أسعار الشراء
    res.json(out);
  }),
);

// ═════════ المشتريات ═════════
const purchaseBody = z.object({
  supplierId: zId,
  invoiceNumber: zOptStr,
  clientRef: z.string().max(80).optional(),
  scanId: zOptId, // الفاتورة اتقرت بالذكاء الاصطناعي
  items: z
    .array(
      z.object({
        productId: zId,
        // بدون packSize: quantity بالقطعة و unitCost تكلفة القطعة
        // مع packSize: quantity = عدد الكراتين و unitCost = سعر الكرتونة
        quantity: zQty,
        unitCost: zMoney,
        packSize: z.coerce.number().int('حجم الكرتونة عدد صحيح').min(2).max(100000).optional(),
        packName: z.string().max(40).optional(),
        // للمخزن: عدد العبوات بحجم warehousePackSize (الافتراضي حجم الكرتونة). 1 = قطع فكة، 6 = تجميع القطع نص دستة… إلخ
        toWarehousePacks: z.coerce.number().int('المخزن بعدد صحيح').min(0).default(0),
        warehousePackSize: z.coerce.number().int('حجم التخزين عدد صحيح').min(1).max(100000).optional(),
        sellingPrice: zMoney.optional(), // سعر بيع القطعة الجديد (لو اتغير) — يتحدث مع الاستلام
        rawName: z.string().max(200).optional(), // الاسم كما كتبه المندوب (من قراءة الصورة) — يتحفظ في ذاكرة المورد
      }),
    )
    .min(1, 'أضف منتجًا واحدًا على الأقل'),
  discount: zMoney.default(0),
  plannedPaid: zMoney.default(0),
  paymentMethodId: zOptId,
  notes: zOptStr,
  receive: z.boolean().default(false),
});

/** سعر بيع القطعة اتعدّل من شاشة الفاتورة: يتحدث على المنتج (لصاحب صلاحية تعديل المنتجات فقط) */
async function applySellingPrices(tx: Tx, req: any, items: { productId: number; sellingPrice?: number }[]) {
  const changes = items.filter((i) => i.sellingPrice != null && i.sellingPrice > 0);
  if (!changes.length) return;
  if (!can(req, 'products.manage')) fail(403, 'تعديل سعر البيع يحتاج صلاحية «إضافة وتعديل المنتجات»');
  for (const i of changes) {
    const p = await tx.product.findUnique({ where: { id: i.productId }, select: { sellingPrice: true, name: true } });
    if (!p || Math.abs(p.sellingPrice - i.sellingPrice!) < EPS) continue;
    await tx.product.update({ where: { id: i.productId }, data: { sellingPrice: r2(i.sellingPrice!) } });
    await audit(tx, req.user!.id, 'UPDATE', 'product', i.productId, { sellingPrice: { from: p.sellingPrice, to: r2(i.sellingPrice!) }, from: 'purchase' });
  }
}

/** بنود الفاتورة بالقطعة: الكرتونة تتحول لقطع، وسعر الكرتونة لتكلفة قطعة؛ والمخزن بكراتين كاملة ≤ عدد الكراتين */
function purchaseLines(items: z.infer<typeof purchaseBody>['items']) {
  return items.map((i) => {
    const pieces = i.packSize ? i.quantity * i.packSize : i.quantity;
    const whSize = i.warehousePackSize ?? i.packSize ?? 1;
    const whPieces = i.toWarehousePacks * whSize;
    if (whPieces > pieces + 1e-6) fail(400, `اللي داخل المخزن (${r3(whPieces)} قطعة) أكتر من الفاتورة (${r3(pieces)} قطعة)`);
    if (!i.packSize) {
      return { productId: i.productId, quantity: i.quantity, unitCost: r4(i.unitCost), lineTotal: r2(i.quantity * i.unitCost), packSize: null, packs: null, packName: null, toWarehousePacks: i.toWarehousePacks, whPackSize: i.toWarehousePacks > 0 ? whSize : null };
    }
    if (Math.abs(i.quantity - Math.round(i.quantity)) > 1e-6) fail(400, 'عدد الكراتين لازم يكون عدد صحيح');
    return {
      productId: i.productId,
      quantity: r3(i.quantity * i.packSize),
      unitCost: r4(i.unitCost / i.packSize),
      lineTotal: r2(i.quantity * i.unitCost),
      packSize: i.packSize,
      packs: i.quantity,
      packName: i.packName?.trim() || 'كرتونة',
      toWarehousePacks: i.toWarehousePacks,
      whPackSize: i.toWarehousePacks > 0 ? whSize : null,
    };
  });
}

/** UC-02: تأكيد الاستلام — هنا فقط يزيد المخزون وتُسجّل المديونية والدفع */
async function receivePurchase(tx: Tx, purchaseId: number, userId: number, paid: number, paymentMethodId: number | null) {
  const p = await tx.purchase.findUnique({ where: { id: purchaseId }, include: { items: true } });
  if (!p) fail(404, 'فاتورة الشراء غير موجودة');
  if (p!.status !== 'DRAFT' && p!.status !== 'REVIEW') fail(400, 'الفاتورة مستلمة أو ملغاة بالفعل');
  if (p!.items.some((i) => !(i.unitCost > 0))) fail(400, 'اكتب سعر الشراء لكل الأصناف قبل تأكيد الاستلام', 'MISSING_COST');
  if (paid > p!.total + EPS) fail(400, 'المبلغ المدفوع أكبر من إجمالي الفاتورة');
  // خصم الفاتورة يُوزَّع على تكلفة كل الأصناف بنفس النسبة (التكلفة الحقيقية بعد الخصم)
  const gross = p!.items.reduce((a, i) => a + i.lineTotal, 0);
  const factor = gross > 0 ? (gross - p!.discount) / gross : 1;
  for (const i of p!.items) {
    const cost = r4(i.unitCost * factor);
    const base = { productId: i.productId, unitCost: cost, type: 'PURCHASE', refType: 'purchase', refId: p!.id, userId, note: p!.internalNumber };
    const whSize = i.whPackSize ?? i.packSize ?? 1;
    const whPieces = i.toWarehousePacks > 0 ? r3(i.toWarehousePacks * whSize) : 0;
    if (whPieces > 0) await stockIn(tx, { ...base, qty: whPieces, location: 'WAREHOUSE', packSize: whSize });
    const shopPieces = r3(i.quantity - whPieces);
    if (shopPieces > EPS) await stockIn(tx, { ...base, qty: shopPieces, location: 'SHOP' });
    await tx.product.update({ where: { id: i.productId }, data: { purchasePrice: cost } });
    await tx.supplierProductPrice.create({ data: { supplierId: p!.supplierId, productId: i.productId, price: cost, source: 'PURCHASE', notes: p!.internalNumber } });
    // المورد جاب كرتونة بحجم مش مسجل للمنتج → نسجلها عبوة للمورد ده (يفتكرها المرة الجاية)
    if (i.packSize) {
      const exists = await tx.productPackage.findFirst({ where: { productId: i.productId, pieces: i.packSize, isActive: true } });
      if (!exists) await tx.productPackage.create({ data: { productId: i.productId, name: i.packName ?? 'كرتونة', pieces: i.packSize, supplierId: p!.supplierId } });
    }
  }
  await supplierTx(tx, { supplierId: p!.supplierId, type: 'PURCHASE', amount: p!.total, refType: 'purchase', refId: p!.id, userId, note: `${p!.internalNumber}${p!.invoiceNumber ? ' / ' + p!.invoiceNumber : ''}` });
  await tx.purchase.update({ where: { id: p!.id }, data: { status: 'RECEIVED', receivedAt: new Date(), receivedBy: userId, paid: 0 } });
  if (paid > EPS) {
    if (!paymentMethodId) fail(400, 'اختر طريقة الدفع');
    await paySupplier(tx, { supplierId: p!.supplierId, amount: paid, paymentMethodId: paymentMethodId!, purchaseId: p!.id, note: `دفعة ${p!.internalNumber}`, userId });
  }
  await audit(tx, userId, 'RECEIVE', 'purchase', p!.id, { total: p!.total, discount: p!.discount, paid, toWarehouse: p!.items.filter((i) => i.toWarehousePacks > 0).map((i) => ({ productId: i.productId, packs: i.toWarehousePacks, packSize: i.whPackSize ?? i.packSize })) });
}

purchasesRouter.get(
  '/purchases',
  requirePerm('purchases.manage'),
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 90);
    const where: any = { createdAt: { gte: from, lte: to } };
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.supplierId) where.supplierId = Number(req.query.supplierId);
    const names = await userNames();
    const rows = await prisma.purchase.findMany({ where, include: { supplier: true, returns: true, _count: { select: { items: true } } }, orderBy: { id: 'desc' }, take: 1000 });
    res.json(
      rows.map((p) => ({
        id: p.id,
        internalNumber: p.internalNumber,
        invoiceNumber: p.invoiceNumber,
        supplierId: p.supplierId,
        supplierName: p.supplier.name,
        total: p.total,
        paid: p.paid,
        returnsTotal: r2(p.returns.reduce((a, r) => a + r.total, 0)),
        remaining: p.status === 'RECEIVED' ? r2(p.total - p.paid - p.returns.filter((r) => r.refundMethod === 'CREDIT').reduce((a, r) => a + r.total, 0)) : 0,
        status: p.status,
        itemsCount: p._count.items,
        userName: names.get(p.userId),
        createdAt: p.createdAt,
        receivedAt: p.receivedAt,
      })),
    );
  }),
);

purchasesRouter.get(
  '/purchases/mine',
  requirePerm('purchases.receive', 'purchases.manage'),
  ah(async (req, res) => {
    const rows = await prisma.purchase.findMany({ where: { userId: req.user!.id }, include: { supplier: true, items: { include: { product: { select: { name: true } } } } }, orderBy: { id: 'desc' }, take: 100 });
    res.json(
      rows.map((p) => ({
        id: p.id,
        internalNumber: p.internalNumber,
        supplierName: p.supplier.name,
        invoiceNumber: p.invoiceNumber,
        status: p.status,
        createdAt: p.createdAt,
        items: p.items.map((i) => ({ name: i.product.name, quantity: i.quantity, packs: i.packs, packSize: i.packSize, packName: i.packName, toWarehousePacks: i.toWarehousePacks, whPackSize: i.whPackSize })),
      })),
    );
  }),
);

purchasesRouter.get(
  '/purchases/:id',
  requirePerm('purchases.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const p = await prisma.purchase.findUnique({
      where: { id },
      include: { supplier: true, items: { include: { product: { select: { name: true, sku: true, sellingPrice: true } } } }, returns: true },
    });
    if (!p) fail(404, 'فاتورة الشراء غير موجودة');
    const names = await userNames();
    const scan = await prisma.invoiceScan.findFirst({ where: { purchaseId: id }, select: { id: true, pages: true } });
    res.json({ ...p, userName: names.get(p!.userId), receivedByName: p!.receivedBy ? names.get(p!.receivedBy) : null, scan: scan ? { id: scan.id, pages: JSON.parse(scan.pages).length } : null });
  }),
);

purchasesRouter.post(
  '/purchases',
  requirePerm('purchases.manage', 'purchases.receive'),
  ah(async (req, res) => {
    const b = parse(purchaseBody, req.body);
    // العامل: الأصناف والكميات والتوزيع بس — من غير أسعار ولا دفع، والفاتورة تروح للمالك «بانتظار المراجعة»
    const byWorker = !can(req, 'purchases.manage');
    if (byWorker) {
      b.receive = false;
      b.discount = 0;
      b.plannedPaid = 0;
      b.paymentMethodId = null;
      for (const i of b.items) {
        i.unitCost = 0;
        delete i.sellingPrice;
      }
    }
    if (b.clientRef) {
      const dup = await prisma.purchase.findUnique({ where: { clientRef: b.clientRef } });
      if (dup) return res.json({ id: dup.id, internalNumber: dup.internalNumber, duplicate: true });
    }
    if (b.scanId) {
      const sc = await prisma.invoiceScan.findUnique({ where: { id: b.scanId } });
      if (!sc) fail(404, 'قراءة الفاتورة غير موجودة');
      if (sc!.purchaseId) {
        const p = await prisma.purchase.findUnique({ where: { id: sc!.purchaseId } });
        return res.json({ id: sc!.purchaseId, internalNumber: p?.internalNumber, duplicate: true });
      }
    }
    const r = await inTx(async (tx) => {
      const supplier = await tx.supplier.findUnique({ where: { id: b.supplierId } });
      if (!supplier) fail(404, 'المورد غير موجود');
      const items = purchaseLines(b.items);
      const gross = r2(items.reduce((s, i) => s + i.lineTotal, 0));
      if (b.discount > gross + EPS) fail(400, 'الخصم أكبر من إجمالي الفاتورة');
      const total = r2(gross - b.discount);
      if (b.plannedPaid > total + EPS) fail(400, 'المبلغ المدفوع أكبر من إجمالي الفاتورة');
      if (b.receive && !byWorker) await applySellingPrices(tx, req, b.items); // سعر البيع الجديد يتطبق وقت الاستلام بس
      const internalNumber = await nextNumber(tx, 'purchase');
      const p = await tx.purchase.create({
        data: { internalNumber, clientRef: b.clientRef ?? null, status: byWorker ? 'REVIEW' : 'DRAFT', supplierId: b.supplierId, invoiceNumber: b.invoiceNumber, total, discount: r2(b.discount), plannedPaid: b.plannedPaid, paymentMethodId: b.paymentMethodId ?? null, notes: b.notes, userId: req.user!.id, items: { create: items } },
      });
      if (byWorker)
        await tx.notification.create({
          data: { type: 'APPROVAL', title: 'بضاعة مستلمة بانتظار مراجعتك', message: `${req.user!.name} استلم بضاعة من «${supplier!.name}» (${items.length} صنف) — اكتب الأسعار وأكد الاستلام`, audience: 'owner', entityType: 'purchase', entityId: p.id },
        });
      await audit(tx, req.user!.id, 'CREATE', 'purchase', p.id, { internalNumber, total, scanId: b.scanId ?? undefined });
      if (b.receive) await receivePurchase(tx, p.id, req.user!.id, b.plannedPaid, b.paymentMethodId ?? null);
      if (b.scanId) {
        // نربط القراءة بالفاتورة (مرة واحدة)، ونفتكر أسماء المندوب للمرة الجاية
        const moved = await tx.invoiceScan.updateMany({ where: { id: b.scanId, purchaseId: null }, data: { status: 'USED', purchaseId: p.id, supplierId: b.supplierId } });
        if (moved.count !== 1) fail(409, 'الفاتورة دي اتسجلت بالفعل من نفس الصورة', 'DUPLICATE_SCAN');
      }
      await rememberLines(tx, b.supplierId, b.items.filter((i) => i.rawName).map((i) => ({ rawName: i.rawName, productId: i.productId, packSize: i.packSize ?? null, packName: i.packName ?? null })));
      return { id: p.id, internalNumber };
    });
    res.json(r);
  }),
);

purchasesRouter.put(
  '/purchases/:id',
  requirePerm('purchases.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(purchaseBody, req.body);
    await inTx(async (tx) => {
      const p = await tx.purchase.findUnique({ where: { id } });
      if (!p) fail(404, 'غير موجودة');
      if (p!.status !== 'DRAFT' && p!.status !== 'REVIEW') fail(400, 'لا يمكن تعديل فاتورة مستلمة؛ استخدم مرتجع المشتريات');
      const items = purchaseLines(b.items);
      const gross = r2(items.reduce((s, i) => s + i.lineTotal, 0));
      if (b.discount > gross + EPS) fail(400, 'الخصم أكبر من إجمالي الفاتورة');
      const total = r2(gross - b.discount);
      if (b.plannedPaid > total + EPS) fail(400, 'المبلغ المدفوع أكبر من إجمالي الفاتورة');
      await tx.purchaseItem.deleteMany({ where: { purchaseId: id } }); // مسودة فقط — لا أثر مالي أو مخزني بعد
      await tx.purchase.update({
        where: { id },
        data: { supplierId: b.supplierId, invoiceNumber: b.invoiceNumber, total, discount: r2(b.discount), plannedPaid: b.plannedPaid, paymentMethodId: b.paymentMethodId ?? null, notes: b.notes, items: { create: items } },
      });
      await audit(tx, req.user!.id, 'UPDATE', 'purchase', id, { total });
      if (b.receive) {
        await applySellingPrices(tx, req, b.items);
        await receivePurchase(tx, id, req.user!.id, b.plannedPaid, b.paymentMethodId ?? null);
      }
    });
    res.json({ ok: true });
  }),
);

purchasesRouter.post(
  '/purchases/:id/receive',
  requirePerm('purchases.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ paid: zMoney.optional(), paymentMethodId: zOptId }), req.body ?? {});
    await inTx(async (tx) => {
      const p = await tx.purchase.findUniqueOrThrow({ where: { id } });
      await receivePurchase(tx, id, req.user!.id, b.paid ?? p.plannedPaid, b.paymentMethodId ?? p.paymentMethodId);
    });
    res.json({ ok: true });
  }),
);

purchasesRouter.post(
  '/purchases/:id/cancel',
  requirePerm('purchases.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const p = await prisma.purchase.findUniqueOrThrow({ where: { id } });
    if (p.status !== 'DRAFT' && p.status !== 'REVIEW') fail(400, 'الفاتورة المستلمة لا تُلغى؛ استخدم مرتجع المشتريات');
    await prisma.purchase.update({ where: { id }, data: { status: 'CANCELLED' } });
    await audit(prisma, req.user!.id, 'CANCEL', 'purchase', id);
    res.json({ ok: true });
  }),
);

purchasesRouter.post(
  '/purchases/:id/returns',
  requirePerm('purchases.manage'),
  ah(async (req, res) => {
    const purchaseId = parse(zId, req.params.id);
    const b = parse(
      z.object({
        // quantity بالقطعة؛ location: المحل أو المخزن (بكراتين كاملة من نفس الحجم). بدونه: نفس مكان الاستلام إن أمكن
        items: z.array(z.object({ purchaseItemId: zId, quantity: zQty, location: z.enum(['SHOP', 'WAREHOUSE']).optional() })).min(1),
        reason: zStr.min(3, 'اكتب سبب المرتجع'),
        refundMethod: z.enum(['CREDIT', 'CASH']),
        paymentMethodId: zOptId,
      }),
      req.body,
    );
    const r = await inTx(async (tx) => {
      const p = await tx.purchase.findUnique({ where: { id: purchaseId }, include: { items: { include: { product: true } } } });
      if (!p || p.status !== 'RECEIVED') fail(400, 'يمكن الإرجاع من فاتورة مستلمة فقط');
      const returnNumber = await nextNumber(tx, 'purchase_return');
      const ret = await tx.purchaseReturn.create({ data: { returnNumber, purchaseId, userId: req.user!.id, reason: b.reason, refundMethod: b.refundMethod, total: 0 } });
      let total = 0;
      for (const ri of b.items) {
        const it = p!.items.find((i) => i.id === ri.purchaseItemId);
        if (!it) fail(400, 'بند غير موجود');
        if (ri.quantity > it!.quantity - it!.returnedQty + EPS) fail(400, `الكمية المرتجعة من «${it!.product.name}» أكبر من المتبقي`);
        const gross = p!.items.reduce((a, i) => a + i.lineTotal, 0);
        const netCost = r4(it!.unitCost * (gross > 0 ? (gross - p!.discount) / gross : 1)); // بعد خصم الفاتورة
        const amount = r2(ri.quantity * netCost);
        total += amount;
        await tx.purchaseReturnItem.create({ data: { returnId: ret.id, purchaseItemId: it!.id, quantity: ri.quantity, amount } });
        await tx.purchaseItem.update({ where: { id: it!.id }, data: { returnedQty: { increment: ri.quantity } } });
        let loc = ri.location;
        const whSz = it!.whPackSize ?? it!.packSize;
        const whOk = !!whSz && Math.abs(ri.quantity / whSz - Math.round(ri.quantity / whSz)) < 1e-6;
        if (!loc) {
          // الكرتونة اللي دخلت المخزن ترجع من المخزن (لو موجودة)، وإلا من المحل
          const row = whOk ? await tx.warehouseStock.findUnique({ where: { productId_packSize: { productId: it!.productId, packSize: whSz! } } }) : null;
          const fromWh = whOk && (row?.packs ?? 0) + 1e-6 >= ri.quantity / whSz!;
          loc = fromWh && (it!.toWarehousePacks > 0 || it!.product.shopQty + EPS < ri.quantity) ? 'WAREHOUSE' : 'SHOP';
        }
        if (loc === 'WAREHOUSE' && !whOk) fail(400, `المرتجع من المخزن بعبوات كاملة (${whSz ?? '—'} قطعة)`);
        await stockOut(tx, { productId: it!.productId, qty: ri.quantity, valueCost: netCost, type: 'PURCHASE_RETURN', refType: 'purchase_return', refId: ret.id, userId: req.user!.id, note: returnNumber, location: loc, packSize: loc === 'WAREHOUSE' ? whSz : undefined });
      }
      total = r2(total);
      await tx.purchaseReturn.update({ where: { id: ret.id }, data: { total } });
      await supplierTx(tx, { supplierId: p!.supplierId, type: 'RETURN', amount: -total, refType: 'purchase_return', refId: ret.id, userId: req.user!.id, note: returnNumber });
      if (b.refundMethod === 'CASH') {
        const methodId = b.paymentMethodId ?? (await tx.paymentMethod.findFirst({ where: { code: 'cash' } }))!.id;
        const m = await methodToCashbox(tx, methodId);
        await cashTx(tx, { cashboxId: m.cashboxId, type: 'SUPPLIER_REFUND', amount: total, refType: 'purchase_return', refId: ret.id, userId: req.user!.id, note: returnNumber });
        await supplierTx(tx, { supplierId: p!.supplierId, type: 'REFUND', amount: total, refType: 'purchase_return', refId: ret.id, userId: req.user!.id, note: `استرداد نقدي ${returnNumber}` });
      }
      await audit(tx, req.user!.id, 'CREATE', 'purchase_return', ret.id, { purchaseId, total, reason: b.reason });
      return { id: ret.id, returnNumber, total };
    });
    res.json(r);
  }),
);
