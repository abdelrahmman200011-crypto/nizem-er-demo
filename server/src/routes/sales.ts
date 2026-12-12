import { Router, Request } from 'express';
import { z } from 'zod';
import { prisma, ah, fail, parse, inTx, Tx, zStr, zOptStr, zMoney, zQty, zId, zOptId, nextNumber, r2, r3, r4, EPS, getSettings, bool, userNames, rangeFromQuery } from '../lib/core.js';
import { requireAuth, requirePerm, can, assertPerm } from '../lib/auth.js';
import { audit, stockIn, stockOut, cashTx, customerTx, customerBalance, methodToCashbox, transferStock } from '../lib/ledger.js';

export const salesRouter = Router();

const saleBody = z.object({
  clientRef: z.string().max(80).optional(),
  customerId: zOptId,
  items: z
    .array(
      z.object({
        productId: zId,
        quantity: zQty, // بالقطعة، أو عدد العبوات لو packageId موجود
        unitPrice: zMoney.optional(), // سعر القطعة، أو سعر العبوة لو packageId موجود
        discount: zMoney.default(0),
        packageId: zOptId, // بيع كرتونة كاملة
        location: z.enum(['SHOP', 'WAREHOUSE']).default('SHOP'), // المخزن: كراتين مقفولة فقط
      }),
    )
    .min(1, 'الفاتورة فارغة'),
  discount: zMoney.default(0),
  payments: z.array(z.object({ paymentMethodId: zId, amount: zMoney })).default([]),
  allowNegative: z.boolean().default(false),
  notes: zOptStr,
});

/** UC-03 / UC-04: تنفيذ عملية بيع كاملة في معاملة واحدة */
salesRouter.post(
  '/sales',
  requirePerm('sales.create'),
  ah(async (req, res) => {
    const b = parse(saleBody, req.body);
    const user = req.user!;

    // منع تكرار الفاتورة إذا أعاد المتصفح الإرسال بعد انقطاع الاتصال
    if (b.clientRef) {
      const existing = await prisma.sale.findUnique({ where: { clientRef: b.clientRef } });
      if (existing) return res.json({ id: existing.id, invoiceNumber: existing.invoiceNumber, duplicate: true });
    }

    const settings = await getSettings();
    if (b.allowNegative && !(can(req, 'inventory.negative') || bool(settings.allow_negative_stock))) {
      fail(403, 'ليس لديك صلاحية البيع بأكثر من الكمية المتاحة');
    }
    const allowNegative = b.allowNegative || bool(settings.allow_negative_stock);

    const sale = await inTx(async (tx) => {
      const ids = [...new Set(b.items.map((i) => i.productId))];
      const products = await tx.product.findMany({ where: { id: { in: ids } }, include: { packages: true } });
      // زبون جملة: السعر الافتراضي = سعر الجملة (لو المنتج ليه سعر جملة)
      const wholesale = b.customerId ? !!(await tx.customer.findUnique({ where: { id: b.customerId }, select: { isWholesale: true } }))?.isWholesale : false;
      const pmap = new Map(products.map((p) => [p.id, p]));

      // 1) حساب البنود
      let gross = 0;
      let lineDiscounts = 0;
      const lines = b.items.map((i) => {
        const p = pmap.get(i.productId);
        if (!p) fail(404, 'منتج غير موجود في الفاتورة');
        if (!p!.isActive) fail(409, `المنتج «${p!.name}» موقوف`);
        // العبوة: الكمية = عدد الكراتين والسعر = سعر الكرتونة؛ ونحوّلها لقطع للمخزون والتكلفة والتقارير
        let pack: { id: number; name: string; pieces: number } | null = null;
        const piecePrice = wholesale && p!.wholesalePrice != null && p!.wholesalePrice > 0 ? p!.wholesalePrice : p!.sellingPrice;
        let defaultPrice = piecePrice;
        if (i.packageId) {
          const k = p!.packages.find((x) => x.id === i.packageId && x.isActive);
          if (!k) fail(404, `العبوة غير موجودة للمنتج «${p!.name}»`);
          if (Math.abs(i.quantity - Math.round(i.quantity)) > 1e-6) fail(400, 'عدد الكراتين لازم يكون عدد صحيح');
          pack = { id: k!.id, name: k!.name, pieces: k!.pieces };
          defaultPrice = wholesale && p!.wholesalePrice ? r2(k!.pieces * piecePrice) : (k!.sellPrice ?? r2(k!.pieces * p!.sellingPrice));
        } else if (i.location === 'WAREHOUSE') {
          fail(400, `المخزن يبيع بالكرتونة فقط — اختر العبوة لـ«${p!.name}»`);
        }
        const price = i.unitPrice ?? defaultPrice;
        if (Math.abs(price - defaultPrice) > EPS && !can(req, 'sales.edit_price')) {
          fail(403, `ليس لديك صلاحية تعديل سعر «${p!.name}»`);
        }
        const lineGross = r2(i.quantity * price);
        if (i.discount > lineGross + EPS) fail(400, `خصم «${p!.name}» أكبر من قيمته`);
        gross += lineGross;
        lineDiscounts += i.discount;
        const pieces = pack ? r3(i.quantity * pack.pieces) : i.quantity;
        return {
          product: p!,
          quantity: pieces,
          unitPrice: pack ? price / pack.pieces : price,
          discount: r2(i.discount),
          lineTotal: r2(lineGross - i.discount),
          pack,
          packs: pack ? i.quantity : null,
          location: i.location,
        };
      });
      gross = r2(gross);
      const subtotal = r2(lines.reduce((s, l) => s + l.lineTotal, 0));
      if (b.discount > subtotal + EPS) fail(400, 'الخصم أكبر من قيمة الفاتورة');
      const totalDiscount = r2(lineDiscounts + b.discount);

      // 2) حدود الخصم
      if (totalDiscount > EPS) {
        if (!user.isOwner && !can(req, 'sales.discount')) fail(403, 'ليس لديك صلاحية منح خصم');
        const pct = gross > 0 ? (totalDiscount / gross) * 100 : 0;
        if (!user.isOwner && pct > user.discountLimitPercent + 0.001) {
          fail(403, `الخصم (${pct.toFixed(1)}%) يتجاوز الحد المسموح لك (${user.discountLimitPercent}%)`, 'DISCOUNT_LIMIT');
        }
      }

      // 3) الضريبة والإجمالي
      const netBeforeTax = r2(subtotal - b.discount);
      const taxRate = bool(settings.tax_enabled) ? Number(settings.tax_rate) || 0 : 0;
      const tax = r2((netBeforeTax * taxRate) / 100);
      const total = r2(netBeforeTax + tax);
      const factor = subtotal > 0 ? netBeforeTax / subtotal : 0;

      // 4) المدفوع والآجل
      const payments = b.payments.filter((p) => p.amount > 0.004);
      const paid = r2(payments.reduce((s, p) => s + p.amount, 0));
      if (paid > total + EPS) fail(400, 'المبلغ المدفوع أكبر من إجمالي الفاتورة (الباقي يُرد للعميل ولا يُسجَّل)');
      const due = r2(total - paid);
      if (due > EPS) {
        if (!b.customerId) fail(400, 'البيع الآجل أو الدفع الجزئي يتطلب اختيار عميل');
        assertPerm(req, 'sales.credit', 'ليس لديك صلاحية البيع الآجل');
        const c = await tx.customer.findUnique({ where: { id: b.customerId! } });
        if (!c || !c.isActive) fail(404, 'العميل غير موجود');
        if (!c!.creditEnabled) fail(400, `البيع الآجل غير مفعّل للعميل «${c!.name}» — فعّله من شاشة العملاء`);
        if (c!.creditLimit > 0) {
          const bal = await customerBalance(tx, c!.id);
          if (bal + due > c!.creditLimit + EPS) fail(400, `تجاوز حد الائتمان للعميل (الحد ${c!.creditLimit}، الرصيد الحالي ${bal})`, 'CREDIT_LIMIT');
        }
      } else if (b.customerId) {
        const c = await tx.customer.findUnique({ where: { id: b.customerId } });
        if (!c) fail(404, 'العميل غير موجود');
      }

      // 5) إنشاء الفاتورة
      const invoiceNumber = await nextNumber(tx, 'sale');
      const s = await tx.sale.create({
        data: {
          invoiceNumber,
          clientRef: b.clientRef,
          customerId: b.customerId ?? null,
          userId: user.id,
          subtotal,
          discount: r2(b.discount),
          taxRate,
          tax,
          total,
          paid,
          due: due > EPS ? due : 0,
          notes: b.notes,
        },
      });

      // 5ب) فتح كرتونة لوحده: لو المحل مش مكفّي والمخزن فيه، ننقل أقل حاجة تكفي (قطع فكة الأول، وبعدين أصغر عبوة)
      const opened: { productId: number; name: string; packs: number; packSize: number; packName: string }[] = [];
      if (bool(settings.auto_open_packs)) {
        const needShop = new Map<number, number>();
        const usedWh = new Map<string, number>();
        for (const l of lines) {
          const k = `${l.product.id}:${l.pack?.pieces ?? 0}`;
          if (l.location === 'WAREHOUSE') usedWh.set(k, (usedWh.get(k) ?? 0) + (l.packs ?? 0));
          else needShop.set(l.product.id, (needShop.get(l.product.id) ?? 0) + l.quantity);
        }
        for (const [productId, need] of needShop) {
          const p = await tx.product.findUnique({ where: { id: productId }, include: { warehouseStock: true, packages: true } });
          if (!p) continue;
          let missing = r3(need - Math.max(0, p.shopQty));
          if (missing <= EPS) continue;
          const rows = p.warehouseStock.filter((w) => w.packs > 0).sort((a, z2) => a.packSize - z2.packSize);
          for (const w of rows) {
            if (missing <= EPS) break;
            const free = w.packs - (usedWh.get(`${p.id}:${w.packSize}`) ?? 0);
            const take = Math.min(free, Math.ceil(missing / w.packSize - 1e-9));
            if (take <= 0) continue;
            const packName = w.packSize === 1 ? 'قطعة فكة' : p.packages.find((k) => k.pieces === w.packSize)?.name ?? 'كرتونة';
            await transferStock(tx, { productId: p.id, packSize: w.packSize, packs: take, to: 'SHOP', userId: user.id, refId: s.id, note: `فتح تلقائي وقت البيع — ${invoiceNumber}` });
            opened.push({ productId: p.id, name: p.name, packs: take, packSize: w.packSize, packName });
            missing = r3(missing - take * w.packSize);
          }
        }
        if (opened.length) await audit(tx, user.id, 'AUTO_OPEN', 'sale', s.id, { invoiceNumber, opened });
      }

      // 6) خصم المخزون وتثبيت التكلفة وقت البيع
      let costTotal = 0;
      for (const l of lines) {
        const { unitCost } = await stockOut(tx, {
          productId: l.product.id,
          qty: l.quantity,
          type: 'SALE',
          refType: 'sale',
          refId: s.id,
          userId: user.id,
          location: l.location,
          packSize: l.pack?.pieces,
          // المخزن لا يبيع كرتونة غير موجودة أبدًا (المخزن كراتين مقفولة فعلية)
          allowNegative: l.location === 'WAREHOUSE' ? false : allowNegative,
        });
        costTotal += unitCost * l.quantity;
        await tx.saleItem.create({
          data: {
            saleId: s.id,
            productId: l.product.id,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: l.discount,
            lineTotal: l.lineTotal,
            costSnapshot: r4(unitCost),
            netUnitPrice: r4((l.lineTotal / l.quantity) * factor),
            packageId: l.pack?.id ?? null,
            packName: l.pack?.name ?? null,
            packSize: l.pack?.pieces ?? null,
            packs: l.packs,
            location: l.location,
          },
        });
      }

      // 7) المدفوعات → الخزينة
      for (const p of payments) {
        const m = await methodToCashbox(tx, p.paymentMethodId);
        await tx.salesPayment.create({ data: { saleId: s.id, paymentMethodId: m.id, amount: r2(p.amount), cashboxId: m.cashboxId } });
        await cashTx(tx, { cashboxId: m.cashboxId, type: 'SALE', amount: p.amount, refType: 'sale', refId: s.id, userId: user.id, note: invoiceNumber });
      }
      // 8) الآجل → حساب العميل (وليس الخزينة)
      if (due > EPS) {
        await customerTx(tx, { customerId: b.customerId!, type: 'SALE_CREDIT', amount: due, refType: 'sale', refId: s.id, userId: user.id, note: `فاتورة ${invoiceNumber}` });
      }

      await tx.sale.update({ where: { id: s.id }, data: { costTotal: r2(costTotal) } });
      await audit(tx, user.id, 'CREATE', 'sale', s.id, { invoiceNumber, total, paid, due });
      return { id: s.id, invoiceNumber, opened };
    });
    res.json(sale);
  }),
);

function saleListJson(req: Request, s: any, names: Map<number, string>) {
  const showProfit = can(req, 'profit.view');
  return {
    id: s.id,
    invoiceNumber: s.invoiceNumber,
    customerId: s.customerId,
    customerName: s.customer?.name ?? null,
    userName: names.get(s.userId),
    subtotal: s.subtotal,
    discount: s.discount,
    tax: s.tax,
    total: s.total,
    paid: s.paid,
    due: s.due,
    status: s.status,
    returnsTotal: s.returns ? r2(s.returns.reduce((a: number, r: any) => a + r.totalRefund, 0)) : undefined,
    profit: showProfit ? r2(s.total - s.tax - s.costTotal) : undefined,
    userId: s.userId,
    itemsCount: s._count?.items ?? s.items?.length,
    createdAt: s.createdAt,
  };
}

salesRouter.get(
  '/sales',
  requirePerm('sales.view'),
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 0);
    const where: any = { createdAt: { gte: from, lte: to } };
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.customerId) where.customerId = Number(req.query.customerId);
    const q = String(req.query.q ?? '').trim();
    if (q) where.OR = [{ invoiceNumber: { contains: q } }, { customer: { name: { contains: q } } }];
    // العامل يرى فواتيره فقط ما لم يملك صلاحية التقارير
    if (!can(req, 'reports.financial')) where.userId = req.user!.id;
    else if (req.query.userId) where.userId = Number(req.query.userId); // فلتر الكاشير (لصاحب الصلاحية)
    const names = await userNames();
    const sales = await prisma.sale.findMany({ where, include: { customer: true, returns: true, _count: { select: { items: true } } }, orderBy: { id: 'desc' }, take: 1000 });
    res.json(sales.map((s) => saleListJson(req, s, names)));
  }),
);

salesRouter.get(
  '/sales/:id',
  requirePerm('sales.view'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const s = await prisma.sale.findUnique({
      where: { id },
      include: {
        customer: true,
        items: { include: { product: { select: { name: true, sku: true, unit: true } } } },
        payments: { include: { paymentMethod: true } },
        returns: { include: { items: true } },
      },
    });
    if (!s) fail(404, 'الفاتورة غير موجودة');
    if (!can(req, 'reports.financial') && s!.userId !== req.user!.id) fail(403, 'لا يمكنك عرض فواتير مستخدم آخر');
    const names = await userNames();
    const showCost = can(req, 'profit.view');
    const pending = await prisma.approvalRequest.findFirst({ where: { type: 'CANCEL_SALE', entityId: id, status: 'PENDING' } });
    res.json({
      ...saleListJson(req, s, names),
      taxRate: s!.taxRate,
      notes: s!.notes,
      cancelReason: s!.cancelReason,
      cancelledAt: s!.cancelledAt,
      cancelledByName: s!.cancelledBy ? names.get(s!.cancelledBy) : null,
      customerPhone: s!.customer?.phone ?? null,
      customerBalance: s!.customerId && can(req, 'customers.debts') ? await customerBalance(prisma, s!.customerId) : undefined,
      pendingCancelRequest: !!pending,
      items: s!.items.map((i) => ({
        id: i.id,
        productId: i.productId,
        productName: i.product.name,
        sku: i.product.sku,
        unitName: i.product.unit?.name ?? 'قطعة',
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        discount: i.discount,
        lineTotal: i.lineTotal,
        netUnitPrice: i.netUnitPrice,
        returnedQty: i.returnedQty,
        packName: i.packName,
        packSize: i.packSize,
        packs: i.packs,
        location: i.location,
        costSnapshot: showCost ? i.costSnapshot : undefined,
      })),
      payments: s!.payments.map((p) => ({ method: p.paymentMethod.name, amount: p.amount, paidAt: p.paidAt })),
      returns: s!.returns.map((r) => ({ id: r.id, returnNumber: r.returnNumber, reason: r.reason, totalRefund: r.totalRefund, refundMethod: r.refundMethod, userName: names.get(r.userId), createdAt: r.createdAt })),
    });
  }),
);

// ───────── المرتجعات ─────────
salesRouter.post(
  '/sales/:id/returns',
  requirePerm('sales.return'),
  ah(async (req, res) => {
    const saleId = parse(zId, req.params.id);
    const b = parse(
      z.object({
        items: z.array(z.object({ saleItemId: zId, quantity: zQty })).min(1),
        reason: zStr.min(3, 'اكتب سبب المرتجع'),
        refundMethod: z.enum(['CASH', 'CREDIT']),
        paymentMethodId: zOptId,
      }),
      req.body,
    );
    const result = await inTx(async (tx) => {
      const sale = await tx.sale.findUnique({ where: { id: saleId }, include: { items: { include: { product: true } } } });
      if (!sale) fail(404, 'الفاتورة غير موجودة');
      if (sale!.status !== 'COMPLETED') fail(400, 'لا يمكن الإرجاع من فاتورة ملغاة');
      if (b.refundMethod === 'CREDIT' && !sale!.customerId) fail(400, 'الخصم من المديونية يتطلب فاتورة مرتبطة بعميل');

      const returnNumber = await nextNumber(tx, 'sale_return');
      const ret = await tx.salesReturn.create({
        data: { returnNumber, saleId, userId: req.user!.id, reason: b.reason, refundMethod: b.refundMethod, totalRefund: 0 },
      });
      let totalRefund = 0;
      for (const ri of b.items) {
        const item = sale!.items.find((i) => i.id === ri.saleItemId);
        if (!item) fail(400, 'بند غير موجود في الفاتورة');
        const remaining = item!.quantity - item!.returnedQty;
        if (ri.quantity > remaining + EPS) fail(400, `الكمية المرتجعة من «${item!.product.name}» أكبر من المتبقي (${remaining})`);
        const revenue = r2(item!.netUnitPrice * ri.quantity);
        const refund = r2(revenue * (1 + sale!.taxRate / 100));
        const cost = r2(item!.costSnapshot * ri.quantity);
        totalRefund += refund;
        await tx.salesReturnItem.create({
          data: { returnId: ret.id, saleItemId: item!.id, quantity: ri.quantity, refundAmount: refund, revenueAmount: revenue, costAmount: cost },
        });
        await tx.saleItem.update({ where: { id: item!.id }, data: { returnedQty: { increment: ri.quantity } } });
        // البضاعة تعود للمخزن بتكلفتها وقت البيع
        await stockIn(tx, { productId: item!.productId, qty: ri.quantity, unitCost: item!.costSnapshot, type: 'SALE_RETURN', refType: 'sales_return', refId: ret.id, userId: req.user!.id, note: `${returnNumber} / ${sale!.invoiceNumber}`, ...returnPlace(item!, ri.quantity) });
      }
      totalRefund = r2(totalRefund);
      if (b.refundMethod === 'CASH') {
        const methodId = b.paymentMethodId ?? (await tx.paymentMethod.findFirst({ where: { code: 'cash' } }))!.id;
        const m = await methodToCashbox(tx, methodId);
        await cashTx(tx, { cashboxId: m.cashboxId, type: 'SALE_RETURN', amount: -totalRefund, refType: 'sales_return', refId: ret.id, userId: req.user!.id, note: returnNumber });
      } else {
        await customerTx(tx, { customerId: sale!.customerId!, type: 'RETURN', amount: -totalRefund, refType: 'sales_return', refId: ret.id, userId: req.user!.id, note: `مرتجع ${returnNumber}` });
      }
      await tx.salesReturn.update({ where: { id: ret.id }, data: { totalRefund } });
      await audit(tx, req.user!.id, 'CREATE', 'sales_return', ret.id, { saleId, returnNumber, totalRefund, reason: b.reason });
      return { id: ret.id, returnNumber, totalRefund };
    });
    res.json(result);
  }),
);

/** البضاعة المرتجعة تعود لنفس المكان: المخزن إن كانت كراتين كاملة من نفس الحجم، وإلا المحل */
function returnPlace(item: { location: string; packSize: number | null }, qty: number) {
  if (item.location === 'WAREHOUSE' && item.packSize) {
    const packs = qty / item.packSize;
    if (Math.abs(packs - Math.round(packs)) < 1e-6) return { location: 'WAREHOUSE' as const, packSize: item.packSize };
  }
  return { location: 'SHOP' as const };
}

// ───────── الإلغاء ─────────
async function cancelSale(tx: Tx, saleId: number, userId: number, reason: string) {
  const sale = await tx.sale.findUnique({ where: { id: saleId }, include: { items: true, payments: true, returns: true } });
  if (!sale) fail(404, 'الفاتورة غير موجودة');
  if (sale!.status !== 'COMPLETED') fail(400, 'الفاتورة ملغاة بالفعل');
  if (sale!.returns.length) fail(400, 'لا يمكن إلغاء فاتورة عليها مرتجعات؛ استخدم المرتجع لباقي البنود');
  // عكس المخزون
  for (const i of sale!.items) {
    await stockIn(tx, { productId: i.productId, qty: i.quantity, unitCost: i.costSnapshot, type: 'SALE_CANCEL', refType: 'sale', refId: sale!.id, userId, note: `إلغاء ${sale!.invoiceNumber}`, ...returnPlace(i, i.quantity) });
  }
  // عكس المدفوعات
  for (const p of sale!.payments) {
    await cashTx(tx, { cashboxId: p.cashboxId, type: 'SALE_CANCEL', amount: -p.amount, refType: 'sale', refId: sale!.id, userId, note: `إلغاء ${sale!.invoiceNumber}` });
  }
  // عكس الآجل
  if (sale!.due > EPS && sale!.customerId) {
    await customerTx(tx, { customerId: sale!.customerId, type: 'SALE_CANCEL', amount: -sale!.due, refType: 'sale', refId: sale!.id, userId, note: `إلغاء ${sale!.invoiceNumber}` });
  }
  await tx.sale.update({ where: { id: sale!.id }, data: { status: 'CANCELLED', cancelReason: reason, cancelledBy: userId, cancelledAt: new Date() } });
  await audit(tx, userId, 'CANCEL', 'sale', sale!.id, { invoiceNumber: sale!.invoiceNumber, reason });
  return sale!;
}

salesRouter.post(
  '/sales/:id/cancel',
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const { reason } = parse(z.object({ reason: zStr.min(3, 'اكتب سبب الإلغاء') }), req.body);
    if (can(req, 'sales.void')) {
      await inTx(async (tx) => {
        await cancelSale(tx, id, req.user!.id, reason);
        await tx.approvalRequest.updateMany({
          where: { type: 'CANCEL_SALE', entityId: id, status: 'PENDING' },
          data: { status: 'APPROVED', decidedBy: req.user!.id, decidedAt: new Date(), decisionNote: 'أُلغيت مباشرة' },
        });
      });
      return res.json({ status: 'CANCELLED' });
    }
    assertPerm(req, 'sales.void.request');
    const sale = await prisma.sale.findUnique({ where: { id }, include: { returns: { select: { id: true } } } });
    if (!sale || sale.status !== 'COMPLETED') fail(400, 'الفاتورة غير قابلة للإلغاء');
    if (sale!.returns.length) fail(400, 'لا يمكن إلغاء فاتورة عليها مرتجعات؛ استخدم المرتجع لباقي البنود');
    const pending = await prisma.approvalRequest.findFirst({ where: { type: 'CANCEL_SALE', entityId: id, status: 'PENDING' } });
    if (pending) fail(409, 'يوجد طلب إلغاء قيد المراجعة لهذه الفاتورة');
    const ar = await prisma.approvalRequest.create({
      data: { type: 'CANCEL_SALE', entityType: 'sale', entityId: id, reason, requestedBy: req.user!.id },
    });
    await prisma.notification.create({
      data: { type: 'APPROVAL', title: 'طلب إلغاء فاتورة', message: `${req.user!.name} يطلب إلغاء الفاتورة ${sale!.invoiceNumber}: ${reason}`, audience: 'owner', entityType: 'approval', entityId: ar.id },
    });
    await audit(prisma, req.user!.id, 'REQUEST_CANCEL', 'sale', id, { reason });
    res.json({ status: 'PENDING_APPROVAL' });
  }),
);

// ───────── طلبات الموافقة ─────────
salesRouter.get(
  '/approvals',
  requirePerm('sales.void', 'sales.void.request'),
  ah(async (req, res) => {
    const names = await userNames();
    const where: any = {};
    if (!can(req, 'sales.void')) where.requestedBy = req.user!.id;
    if (req.query.status) where.status = String(req.query.status);
    const rows = await prisma.approvalRequest.findMany({ where, orderBy: { id: 'desc' }, take: 200 });
    const sales = await prisma.sale.findMany({ where: { id: { in: rows.map((r) => r.entityId) } }, select: { id: true, invoiceNumber: true, total: true } });
    const smap = new Map(sales.map((s) => [s.id, s]));
    res.json(
      rows.map((r) => ({
        ...r,
        invoiceNumber: smap.get(r.entityId)?.invoiceNumber,
        saleTotal: smap.get(r.entityId)?.total,
        requestedByName: names.get(r.requestedBy),
        decidedByName: r.decidedBy ? names.get(r.decidedBy) : null,
      })),
    );
  }),
);

salesRouter.post(
  '/approvals/:id/:decision(approve|reject)',
  requirePerm('sales.void'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const approve = req.params.decision === 'approve';
    const { note } = parse(z.object({ note: zOptStr }), req.body ?? {});
    await inTx(async (tx) => {
      const ar = await tx.approvalRequest.findUnique({ where: { id } });
      if (!ar || ar.status !== 'PENDING') fail(400, 'الطلب غير موجود أو تمت مراجعته');
      if (approve) await cancelSale(tx, ar!.entityId, req.user!.id, `${ar!.reason} (بطلب من ${(await userNames()).get(ar!.requestedBy)})`);
      await tx.approvalRequest.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedBy: req.user!.id, decidedAt: new Date(), decisionNote: note } });
      await tx.notification.updateMany({ where: { type: 'APPROVAL', entityId: id }, data: { isRead: true } });
      await audit(tx, req.user!.id, approve ? 'APPROVE' : 'REJECT', 'approval', id, { note });
    });
    res.json({ ok: true });
  }),
);
