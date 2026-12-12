// أدوات المالك: «اطلب من المندوب» (الطلبية متجمعة حسب المورد) و«ملخص آخر اليوم»
import { Router } from 'express';
import { prisma, ah, r2, r3, EPS, getSettings, startOfDay, endOfDay } from '../lib/core.js';
import { requirePerm } from '../lib/auth.js';
import { financialSummary } from './reports.js';

export const ownerRouter = Router();

const DAY = 86400000;
const COVER_DAYS = 14; // الطلبية تكفي أسبوعين

/** الطلبية: الأصناف اللي محتاجة تتطلب + الكمية المقترحة بالكرتونة، متجمعة حسب آخر مورد جابها */
export async function reorderList() {
  const since = new Date(Date.now() - COVER_DAYS * DAY);
  const products = await prisma.product.findMany({ where: { isActive: true }, include: { warehouseStock: true, packages: true } });
  const sold = await prisma.saleItem.groupBy({ by: ['productId'], where: { sale: { status: 'COMPLETED', createdAt: { gte: since } } }, _sum: { quantity: true } });
  const soldMap = new Map(sold.map((s) => [s.productId, s._sum.quantity ?? 0]));
  // آخر شراء مستلم لكل صنف: المورد وحجم الكرتونة والسعر
  const lastItems = await prisma.purchaseItem.findMany({
    where: { purchase: { status: 'RECEIVED' } },
    include: { purchase: { select: { supplierId: true, receivedAt: true } } },
    orderBy: { id: 'desc' },
  });
  const last = new Map<number, (typeof lastItems)[number]>();
  for (const it of lastItems) if (!last.has(it.productId)) last.set(it.productId, it);
  const suppliers = await prisma.supplier.findMany();
  const smap = new Map(suppliers.map((s) => [s.id, s]));

  const groups = new Map<number, { supplierId: number | null; supplierName: string; phone: string | null; lines: any[] }>();
  for (const p of products) {
    const whPieces = p.warehouseStock.reduce((a, w) => a + Math.max(0, w.packs) * w.packSize, 0);
    const whPacks = p.warehouseStock.filter((w) => w.packSize > 1).reduce((a, w) => a + Math.max(0, w.packs), 0);
    const stock = Math.max(0, p.shopQty) + whPieces;
    const perDay = (soldMap.get(p.id) ?? 0) / COVER_DAYS;
    const daysLeft = perDay > 0 ? stock / perDay : null;
    let reason = '';
    if (stock <= EPS && (perDay > 0 || p.minStock > 0)) reason = 'خلص';
    else if (p.minStock > 0 && p.shopQty <= p.minStock + EPS && whPieces <= EPS) reason = 'المحل ناقص والمخزن فاضي';
    else if (p.warehouseMinPacks > 0 && whPacks <= p.warehouseMinPacks) reason = 'المخزن وصل للحد الأدنى';
    else if (daysLeft != null && daysLeft < 5) reason = `هيخلص خلال ${Math.max(1, Math.floor(daysLeft))} يوم`;
    if (!reason) continue;

    const li = last.get(p.id);
    const sup = li ? smap.get(li.purchase.supplierId) : null;
    const packSize = li?.packSize ?? p.packages.find((k) => !k.supplierId || k.supplierId === sup?.id)?.pieces ?? 1;
    const packName = packSize > 1 ? (li?.packName ?? p.packages.find((k) => k.pieces === packSize)?.name ?? 'كرتونة') : 'قطعة';
    const target = Math.max(perDay * COVER_DAYS, p.minStock * 2, p.warehouseMinPacks * packSize + p.minStock, packSize);
    const packs = Math.max(1, Math.ceil(Math.max(0, target - stock) / packSize - 1e-9));
    const pieceCost = li ? (li.packSize ? li.lineTotal / (li.quantity || 1) : li.unitCost) : p.purchasePrice;
    const key = sup?.id ?? 0;
    if (!groups.has(key)) groups.set(key, { supplierId: sup?.id ?? null, supplierName: sup?.name ?? 'من غير مورد معروف', phone: sup?.phone ?? null, lines: [] });
    groups.get(key)!.lines.push({
      productId: p.id,
      name: p.name,
      reason,
      shopQty: r3(p.shopQty),
      warehouseQty: r3(whPieces),
      perWeek: r2(perDay * 7),
      packSize,
      packName,
      packs,
      unitCost: r2(pieceCost * packSize), // سعر الكرتونة آخر مرة (للمالك بس)
    });
  }
  return [...groups.values()].map((g) => ({ ...g, lines: g.lines.sort((a, b) => (a.reason === 'خلص' ? -1 : 0) - (b.reason === 'خلص' ? -1 : 0)) })).sort((a, b) => (a.supplierId ? 0 : 1) - (b.supplierId ? 0 : 1) || b.lines.length - a.lines.length);
}

ownerRouter.get(
  '/reorder',
  requirePerm('purchases.manage'),
  ah(async (_req, res) => res.json(await reorderList())),
);

/** ملخص يوم: المبيعات والمكسب والكاش والآجل، وحركات العامل (مرتجعات/إلغاءات/خصومات)، واللي خلص، والبيع تحت التكلفة */
export async function dailySummary(day: Date) {
  const from = startOfDay(day);
  const to = endOfDay(day);
  const f = await financialSummary(from, to);
  const users = new Map((await prisma.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const returns = await prisma.salesReturn.findMany({ where: { createdAt: { gte: from, lte: to } }, select: { totalRefund: true, userId: true, reason: true } });
  const cancelled = await prisma.sale.findMany({ where: { status: 'CANCELLED', cancelledAt: { gte: from, lte: to } }, select: { invoiceNumber: true, total: true, cancelReason: true, userId: true } });
  const discounted = await prisma.sale.findMany({ where: { status: 'COMPLETED', createdAt: { gte: from, lte: to }, discount: { gt: 0 } }, select: { discount: true, userId: true } });
  const items = await prisma.saleItem.findMany({ where: { sale: { status: 'COMPLETED', createdAt: { gte: from, lte: to } } }, include: { product: { select: { name: true } } } });
  const belowCost = items.filter((i) => i.netUnitPrice + 1e-6 < i.costSnapshot).map((i) => ({ name: i.product.name, price: r2(i.netUnitPrice), cost: r2(i.costSnapshot) }));
  const byUser = new Map<string, { sales: number; total: number }>();
  for (const s of await prisma.sale.findMany({ where: { status: 'COMPLETED', createdAt: { gte: from, lte: to } }, select: { userId: true, total: true } })) {
    const n = users.get(s.userId) ?? '؟';
    const x = byUser.get(n) ?? { sales: 0, total: 0 };
    x.sales++;
    x.total = r2(x.total + s.total);
    byUser.set(n, x);
  }
  const cashBox = await prisma.cashbox.findFirst({ where: { isCash: true, isActive: true } });
  const drawer = cashBox ? r2((await prisma.cashTransaction.aggregate({ where: { cashboxId: cashBox.id }, _sum: { amount: true } }))._sum.amount ?? 0) : 0;
  const collected = r2(-((await prisma.customerTransaction.aggregate({ where: { type: 'PAYMENT', createdAt: { gte: from, lte: to } }, _sum: { amount: true } }))._sum.amount ?? 0));
  const outOfStock = (await prisma.product.findMany({ where: { isActive: true }, include: { warehouseStock: true } }))
    .filter((p) => p.shopQty <= EPS && p.warehouseStock.every((w) => w.packs <= 0) && (p.minStock > 0 || items.some((i) => i.productId === p.id)))
    .map((p) => p.name);
  return {
    date: from,
    salesCount: f.salesCount,
    salesTotal: f.salesTotal,
    netSales: f.netSales,
    grossProfit: f.grossProfit,
    grossMargin: f.grossMargin,
    expenses: f.expenses,
    netProfit: f.netProfit,
    creditSales: f.creditSales,
    collected,
    drawer,
    byUser: [...byUser.entries()].map(([name, v]) => ({ name, ...v })),
    returns: { count: returns.length, total: r2(returns.reduce((a, r) => a + r.totalRefund, 0)), list: returns.map((r) => ({ by: users.get(r.userId) ?? '؟', total: r2(r.totalRefund), reason: r.reason })) },
    cancelled: cancelled.map((c) => ({ invoiceNumber: c.invoiceNumber, total: c.total, reason: c.cancelReason, by: users.get(c.userId) ?? '؟' })),
    discounts: { count: discounted.length, total: r2(discounted.reduce((a, d) => a + d.discount, 0)) },
    belowCost,
    outOfStock,
  };
}

ownerRouter.get(
  '/reports/daily-summary',
  requirePerm('reports.financial'),
  ah(async (req, res) => {
    const d = req.query.date ? new Date(String(req.query.date) + 'T12:00:00') : new Date();
    res.json(await dailySummary(isNaN(d.getTime()) ? new Date() : d));
  }),
);

/** إشعار «ملخص النهارده» للمالك مرة واحدة في اليوم في الساعة اللي حددها */
export async function dailySummaryTick() {
  {
    try {
      const s = await getSettings();
      const h = s.daily_summary_hour === '' ? NaN : Number(s.daily_summary_hour);
      if (!Number.isInteger(h) || h < 0 || h > 23 || new Date().getHours() < h) return;
      const today = startOfDay();
      if (await prisma.notification.findFirst({ where: { type: 'DAILY_SUMMARY', createdAt: { gte: today } } })) return;
      const d = await dailySummary(new Date());
      const parts = [`مبيعات ${d.salesTotal} ج (${d.salesCount} فاتورة)`, `مكسب ${d.netProfit} ج`, `الدرج ${d.drawer} ج`];
      if (d.creditSales > 0) parts.push(`آجل جديد ${d.creditSales} ج`);
      if (d.returns.count) parts.push(`${d.returns.count} مرتجع`);
      if (d.cancelled.length) parts.push(`${d.cancelled.length} إلغاء`);
      if (d.belowCost.length) parts.push(`⚠ ${d.belowCost.length} بيع تحت التكلفة`);
      if (d.outOfStock.length) parts.push(`${d.outOfStock.length} صنف خلص`);
      await prisma.notification.create({ data: { type: 'DAILY_SUMMARY', title: '🌙 ملخص النهارده', message: parts.join(' · '), audience: 'owner' } });
    } catch (e) {
      console.error('Daily summary error', e);
    }
  }
}
export function startDailySummary() {
  setTimeout(dailySummaryTick, 15_000);
  setInterval(dailySummaryTick, 10 * 60 * 1000);
}
