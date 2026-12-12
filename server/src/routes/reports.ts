import { Router } from 'express';
import { prisma, ah, r2, r3, EPS, userNames, rangeFromQuery, dayKey, startOfDay, endOfDay } from '../lib/core.js';
import { requireAuth, requirePerm, can } from '../lib/auth.js';

export const reportsRouter = Router();

/**
 * الملخص المالي لفترة. التمييز بين:
 * - إجمالي المبيعات (شامل الضريبة) / صافي المبيعات (بعد المرتجعات وقبل الضريبة)
 * - مجمل الربح = صافي المبيعات − تكلفة البضاعة المباعة (بتكلفة وقت البيع)
 * - صافي الربح التشغيلي = مجمل الربح − المصروفات
 * - صافي النقدية = داخل الخزائن − خارجها (ليس ربحًا)
 * تحصيل الديون وسداد الموردين لا يدخلان في الربح.
 */
export async function financialSummary(from: Date, to: Date, userId?: number) {
  const sales = await prisma.sale.findMany({
    where: { status: 'COMPLETED', createdAt: { gte: from, lte: to }, ...(userId ? { userId } : {}) },
    select: { total: true, tax: true, costTotal: true, discount: true, paid: true, due: true, createdAt: true },
  });
  const retItems = await prisma.salesReturnItem.findMany({
    where: { salesReturn: { createdAt: { gte: from, lte: to }, ...(userId ? { userId } : {}) } },
    select: { refundAmount: true, revenueAmount: true, costAmount: true, salesReturn: { select: { createdAt: true } } },
  });
  const expenses = userId ? [] : await prisma.expense.findMany({ where: { isVoided: false, createdAt: { gte: from, lte: to } }, select: { amount: true, createdAt: true } });
  const cash = userId ? [] : await prisma.cashTransaction.findMany({ where: { createdAt: { gte: from, lte: to } }, select: { amount: true, transactionType: true } });

  const salesTotal = r2(sales.reduce((a, s) => a + s.total, 0));
  const tax = r2(sales.reduce((a, s) => a + s.tax, 0));
  const revenue = r2(salesTotal - tax);
  const cogs = r2(sales.reduce((a, s) => a + s.costTotal, 0));
  const returnsRefund = r2(retItems.reduce((a, r) => a + r.refundAmount, 0));
  const returnsRevenue = r2(retItems.reduce((a, r) => a + r.revenueAmount, 0));
  const returnsCost = r2(retItems.reduce((a, r) => a + r.costAmount, 0));
  const netSales = r2(revenue - returnsRevenue);
  const netCogs = r2(cogs - returnsCost);
  const grossProfit = r2(netSales - netCogs);
  const expensesTotal = r2(expenses.reduce((a, e) => a + e.amount, 0));
  const transfers = new Set(['TRANSFER_IN', 'TRANSFER_OUT']);
  const cashIn = r2(cash.filter((c) => c.amount > 0 && !transfers.has(c.transactionType)).reduce((a, c) => a + c.amount, 0));
  const cashOut = r2(-cash.filter((c) => c.amount < 0 && !transfers.has(c.transactionType)).reduce((a, c) => a + c.amount, 0));
  const withdrawals = r2(-cash.filter((c) => c.transactionType === 'WITHDRAWAL').reduce((a, c) => a + c.amount, 0));

  return {
    salesCount: sales.length,
    salesTotal,
    discounts: r2(sales.reduce((a, s) => a + s.discount, 0)),
    tax,
    creditSales: r2(sales.reduce((a, s) => a + s.due, 0)),
    returnsCount: retItems.length,
    returnsRefund,
    netSales,
    cogs: netCogs,
    grossProfit,
    grossMargin: netSales > 0 ? r2((grossProfit / netSales) * 100) : 0,
    expenses: expensesTotal,
    netProfit: r2(grossProfit - expensesTotal),
    cashIn,
    cashOut,
    netCash: r2(cashIn - cashOut),
    withdrawals,
    avgTicket: sales.length ? r2(salesTotal / sales.length) : 0,
    _raw: { sales, retItems, expenses },
  };
}

export function series(raw: Awaited<ReturnType<typeof financialSummary>>['_raw'], keyFn: (d: Date) => string, keys: string[]) {
  const m = new Map<string, any>(keys.map((k) => [k, { period: k, count: 0, salesTotal: 0, netSales: 0, cogs: 0, grossProfit: 0, expenses: 0, netProfit: 0 }]));
  const get = (d: Date) => {
    const k = keyFn(d);
    if (!m.has(k)) m.set(k, { period: k, count: 0, salesTotal: 0, netSales: 0, cogs: 0, grossProfit: 0, expenses: 0, netProfit: 0 });
    return m.get(k);
  };
  for (const s of raw.sales) {
    const r = get(s.createdAt);
    r.count++;
    r.salesTotal += s.total;
    r.netSales += s.total - s.tax;
    r.cogs += s.costTotal;
  }
  for (const x of raw.retItems) {
    const r = get(x.salesReturn.createdAt);
    r.netSales -= x.revenueAmount;
    r.cogs -= x.costAmount;
  }
  for (const e of raw.expenses) get(e.createdAt).expenses += e.amount;
  return [...m.values()]
    .map((r) => {
      for (const k of ['salesTotal', 'netSales', 'cogs', 'expenses']) r[k] = r2(r[k]);
      r.grossProfit = r2(r.netSales - r.cogs);
      r.netProfit = r2(r.grossProfit - r.expenses);
      return r;
    })
    .sort((a, b) => a.period.localeCompare(b.period));
}

export const monthKey = (d: Date) => dayKey(d).slice(0, 7);

// ───────── لوحة التحكم ─────────
reportsRouter.get(
  '/dashboard',
  requirePerm('dashboard.view'),
  ah(async (req, res) => {
    const full = can(req, 'reports.financial');
    const today = startOfDay();
    const lowStock = await prisma.product.findMany({ where: { isActive: true, minStock: { gt: 0 } }, select: { id: true, name: true, stockQty: true, shopQty: true, minStock: true, sku: true } });
    const low = lowStock.filter((p) => p.shopQty <= p.minStock + EPS).sort((a, b) => a.shopQty - b.shopQty).map(({ shopQty, ...p }) => ({ ...p, stockQty: shopQty }));

    if (!full) {
      // العامل: مبيعاته اليوم فقط ومنتجات ناقصة — بدون أرباح أو أرصدة
      const mine = await financialSummary(today, endOfDay(), req.user!.id);
      return res.json({ limited: true, today: { salesCount: mine.salesCount, salesTotal: mine.salesTotal }, lowStockCount: low.length, lowStock: low.slice(0, 15) });
    }

    const from7 = startOfDay(new Date(Date.now() - 6 * 86400000));
    const [todaySum, week] = await Promise.all([financialSummary(today, endOfDay()), financialSummary(from7, endOfDay())]);
    const keys = Array.from({ length: 7 }, (_, i) => dayKey(new Date(from7.getTime() + i * 86400000)));
    const chart = series(week._raw, dayKey, keys);

    const products = await prisma.product.findMany({ where: { stockQty: { gt: 0 } }, select: { stockQty: true, avgCost: true, sellingPrice: true } });
    const inventoryValue = r2(products.reduce((a, p) => a + p.stockQty * p.avgCost, 0));
    const inventoryRetail = r2(products.reduce((a, p) => a + p.stockQty * p.sellingPrice, 0));

    const cust = await prisma.customerTransaction.groupBy({ by: ['customerId'], _sum: { amount: true } });
    const customerDebts = r2(cust.reduce((a, c) => a + Math.max(0, c._sum.amount ?? 0), 0));
    const sup = await prisma.supplierTransaction.groupBy({ by: ['supplierId'], _sum: { amount: true } });
    const supplierDues = r2(sup.reduce((a, c) => a + Math.max(0, c._sum.amount ?? 0), 0));

    const boxes = await prisma.cashbox.findMany({ where: { isActive: true } });
    const balances = await Promise.all(
      boxes.map(async (b) => ({ id: b.id, name: b.name, balance: r2((await prisma.cashTransaction.aggregate({ where: { cashboxId: b.id }, _sum: { amount: true } }))._sum.amount ?? 0) })),
    );

    const top = await prisma.saleItem.groupBy({
      by: ['productId'],
      where: { sale: { status: 'COMPLETED', createdAt: { gte: from7 } } },
      _sum: { quantity: true, lineTotal: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: 5,
    });
    const topNames = new Map((await prisma.product.findMany({ where: { id: { in: top.map((t) => t.productId) } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    const pendingApprovals = await prisma.approvalRequest.count({ where: { status: 'PENDING' } });
    const { _raw, ...t } = todaySum;

    res.json({
      limited: false,
      today: t,
      inventoryValue,
      inventoryRetail,
      customerDebts,
      supplierDues,
      lowStockCount: low.length,
      lowStock: low.slice(0, 15),
      cashboxes: balances,
      chart,
      topProducts: top.map((x) => ({ productId: x.productId, name: topNames.get(x.productId), qty: r3(x._sum.quantity ?? 0), total: r2(x._sum.lineTotal ?? 0) })),
      pendingApprovals,
    });
  }),
);

// ───────── التقارير ─────────
reportsRouter.use('/reports', requirePerm('reports.financial'));

reportsRouter.get(
  '/reports/summary',
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 0);
    const { _raw, ...s } = await financialSummary(from, to);
    res.json({ from, to, ...s });
  }),
);

reportsRouter.get(
  '/reports/sales',
  ah(async (req, res) => {
    const group = req.query.group === 'month' ? 'month' : 'day';
    const { from, to } = rangeFromQuery(req.query, group === 'month' ? 365 : 30);
    const s = await financialSummary(from, to);
    const keys: string[] = [];
    if (group === 'day') for (let d = new Date(from); d <= to; d = new Date(d.getTime() + 86400000)) keys.push(dayKey(d));
    const rows = series(s._raw, group === 'month' ? monthKey : dayKey, keys);
    const { _raw, ...totals } = s;
    res.json({ from, to, group, rows, totals });
  }),
);

/** أرباح حسب المنتج + أكثر المنتجات مبيعًا */
reportsRouter.get(
  '/reports/products',
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 30);
    const items = await prisma.saleItem.findMany({
      where: { sale: { status: 'COMPLETED', createdAt: { gte: from, lte: to } } },
      select: { productId: true, quantity: true, netUnitPrice: true, costSnapshot: true },
    });
    const rets = await prisma.salesReturnItem.findMany({
      where: { salesReturn: { createdAt: { gte: from, lte: to } } },
      select: { quantity: true, revenueAmount: true, costAmount: true, saleItem: { select: { productId: true } } },
    });
    const m = new Map<number, { qty: number; revenue: number; cost: number; returnedQty: number }>();
    const get = (id: number) => m.get(id) ?? (m.set(id, { qty: 0, revenue: 0, cost: 0, returnedQty: 0 }), m.get(id)!);
    for (const i of items) {
      const r = get(i.productId);
      r.qty += i.quantity;
      r.revenue += i.netUnitPrice * i.quantity;
      r.cost += i.costSnapshot * i.quantity;
    }
    for (const x of rets) {
      const r = get(x.saleItem.productId);
      r.qty -= x.quantity;
      r.returnedQty += x.quantity;
      r.revenue -= x.revenueAmount;
      r.cost -= x.costAmount;
    }
    const prods = await prisma.product.findMany({ where: { id: { in: [...m.keys()] } }, select: { id: true, name: true, sku: true, category: { select: { name: true } } } });
    const pm = new Map(prods.map((p) => [p.id, p]));
    const rows = [...m.entries()].map(([id, r]) => {
      const revenue = r2(r.revenue);
      const cost = r2(r.cost);
      return { productId: id, name: pm.get(id)?.name, sku: pm.get(id)?.sku, category: pm.get(id)?.category?.name, qty: r3(r.qty), returnedQty: r3(r.returnedQty), revenue, cost, profit: r2(revenue - cost), margin: revenue > 0 ? r2(((revenue - cost) / revenue) * 100) : 0 };
    });
    rows.sort((a, b) => b.profit - a.profit);
    res.json({ from, to, rows });
  }),
);

reportsRouter.get(
  '/reports/stagnant',
  ah(async (req, res) => {
    const days = Math.max(1, Number(req.query.days ?? 30));
    const since = startOfDay(new Date(Date.now() - days * 86400000));
    const products = await prisma.product.findMany({ where: { isActive: true, stockQty: { gt: 0 } }, include: { category: true } });
    const last = await prisma.saleItem.groupBy({ by: ['productId'], where: { sale: { status: 'COMPLETED' } }, _max: { id: true } });
    const lastIds = last.map((l) => l._max.id!).filter(Boolean);
    const lastItems = await prisma.saleItem.findMany({ where: { id: { in: lastIds } }, select: { productId: true, sale: { select: { createdAt: true } } } });
    const lastMap = new Map(lastItems.map((i) => [i.productId, i.sale.createdAt]));
    const rows = products
      .map((p) => ({ productId: p.id, name: p.name, sku: p.sku, category: p.category?.name, stockQty: p.stockQty, stockValue: r2(p.stockQty * p.avgCost), lastSaleAt: lastMap.get(p.id) ?? null, createdAt: p.createdAt }))
      .filter((r) => (r.lastSaleAt ? r.lastSaleAt < since : r.createdAt < since))
      .sort((a, b) => b.stockValue - a.stockValue);
    res.json({ days, rows, totalValue: r2(rows.reduce((a, r) => a + r.stockValue, 0)) });
  }),
);

const MOVE_AR: Record<string, string> = { OPENING: 'رصيد افتتاحي', PURCHASE: 'مشتريات', PURCHASE_RETURN: 'مرتجع مشتريات', SALE: 'بيع', SALE_RETURN: 'مرتجع مبيعات', SALE_CANCEL: 'إلغاء بيع', ADJUSTMENT: 'تسوية', COUNT: 'جرد' };

reportsRouter.get(
  '/reports/stock-movements',
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 7);
    const where: any = { createdAt: { gte: from, lte: to } };
    if (req.query.productId) where.productId = Number(req.query.productId);
    if (req.query.type) where.movementType = String(req.query.type);
    const names = await userNames();
    const rows = await prisma.stockMovement.findMany({ where, include: { product: { select: { name: true, sku: true } } }, orderBy: { id: 'desc' }, take: 3000 });
    res.json(rows.map((m) => ({ id: m.id, productName: m.product.name, sku: m.product.sku, type: m.movementType, typeName: MOVE_AR[m.movementType] ?? m.movementType, quantity: m.quantity, unitCost: m.unitCost, balanceAfter: m.balanceAfter, note: m.note, userName: m.userId ? names.get(m.userId) : null, createdAt: m.createdAt })));
  }),
);

reportsRouter.get(
  '/reports/inventory',
  ah(async (_req, res) => {
    const products = await prisma.product.findMany({ where: { isActive: true }, include: { category: true }, orderBy: { name: 'asc' } });
    const rows = products.map((p) => ({ productId: p.id, name: p.name, sku: p.sku, category: p.category?.name, stockQty: p.stockQty, shopQty: p.shopQty, warehouseQty: r3(p.stockQty - p.shopQty), minStock: p.minStock, avgCost: p.avgCost, sellingPrice: p.sellingPrice, costValue: r2(Math.max(0, p.stockQty) * p.avgCost), retailValue: r2(Math.max(0, p.stockQty) * p.sellingPrice), low: p.minStock > 0 && p.shopQty <= p.minStock + EPS }));
    res.json({ rows, totalCost: r2(rows.reduce((a, r) => a + r.costValue, 0)), totalRetail: r2(rows.reduce((a, r) => a + r.retailValue, 0)) });
  }),
);

reportsRouter.get(
  '/reports/customer-debts',
  ah(async (_req, res) => {
    const sums = await prisma.customerTransaction.groupBy({ by: ['customerId'], _sum: { amount: true }, _max: { createdAt: true } });
    const lastPay = await prisma.customerPayment.groupBy({ by: ['customerId'], _max: { paidAt: true } });
    const lp = new Map(lastPay.map((p) => [p.customerId, p._max.paidAt]));
    const custs = await prisma.customer.findMany({ where: { id: { in: sums.map((s) => s.customerId) } } });
    const cm = new Map(custs.map((c) => [c.id, c]));
    const rows = sums
      .map((s) => ({ customerId: s.customerId, name: cm.get(s.customerId)?.name, phone: cm.get(s.customerId)?.phone, balance: r2(s._sum.amount ?? 0), lastActivity: s._max.createdAt, lastPaymentAt: lp.get(s.customerId) ?? null, creditLimit: cm.get(s.customerId)?.creditLimit }))
      .filter((r) => r.balance > EPS)
      .sort((a, b) => b.balance - a.balance);
    res.json({ rows, total: r2(rows.reduce((a, r) => a + r.balance, 0)) });
  }),
);

reportsRouter.get(
  '/reports/supplier-dues',
  ah(async (_req, res) => {
    const sums = await prisma.supplierTransaction.groupBy({ by: ['supplierId'], _sum: { amount: true }, _max: { createdAt: true } });
    const sups = await prisma.supplier.findMany({ where: { id: { in: sums.map((s) => s.supplierId) } } });
    const sm = new Map(sups.map((c) => [c.id, c]));
    const rows = sums
      .map((s) => ({ supplierId: s.supplierId, name: sm.get(s.supplierId)?.name, phone: sm.get(s.supplierId)?.phone, balance: r2(s._sum.amount ?? 0), lastActivity: s._max.createdAt }))
      .filter((r) => r.balance > EPS)
      .sort((a, b) => b.balance - a.balance);
    res.json({ rows, total: r2(rows.reduce((a, r) => a + r.balance, 0)) });
  }),
);

reportsRouter.get(
  '/reports/expenses',
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 30);
    const rows = await prisma.expense.findMany({ where: { isVoided: false, createdAt: { gte: from, lte: to } }, include: { category: true } });
    const by = new Map<string, number>();
    for (const e of rows) by.set(e.category.name, (by.get(e.category.name) ?? 0) + e.amount);
    const byCategory = [...by.entries()].map(([name, total]) => ({ name, total: r2(total) })).sort((a, b) => b.total - a.total);
    res.json({ from, to, byCategory, total: r2(rows.reduce((a, e) => a + e.amount, 0)), count: rows.length });
  }),
);

reportsRouter.get(
  '/reports/employees',
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 30);
    const users = await prisma.user.findMany({ include: { role: true } });
    const rows = await Promise.all(
      users.map(async (u) => {
        const [sales, cancelled, returns, expenses, actions] = await Promise.all([
          prisma.sale.aggregate({ where: { userId: u.id, status: 'COMPLETED', createdAt: { gte: from, lte: to } }, _count: true, _sum: { total: true, discount: true } }),
          prisma.sale.count({ where: { userId: u.id, status: 'CANCELLED', createdAt: { gte: from, lte: to } } }),
          prisma.salesReturn.aggregate({ where: { userId: u.id, createdAt: { gte: from, lte: to } }, _count: true, _sum: { totalRefund: true } }),
          prisma.expense.aggregate({ where: { userId: u.id, isVoided: false, createdAt: { gte: from, lte: to } }, _sum: { amount: true } }),
          prisma.auditLog.count({ where: { userId: u.id, createdAt: { gte: from, lte: to } } }),
        ]);
        return {
          userId: u.id,
          name: u.name,
          roleName: u.role.displayName,
          salesCount: sales._count,
          salesTotal: r2(sales._sum.total ?? 0),
          discounts: r2(sales._sum.discount ?? 0),
          cancelledCount: cancelled,
          returnsCount: returns._count,
          returnsTotal: r2(returns._sum.totalRefund ?? 0),
          expensesTotal: r2(expenses._sum.amount ?? 0),
          actionsCount: actions,
          lastLoginAt: u.lastLoginAt,
        };
      }),
    );
    res.json({ from, to, rows });
  }),
);

// ───────── سجل العمليات ─────────
reportsRouter.get(
  '/audit',
  requirePerm('audit.view'),
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 7);
    const where: any = { createdAt: { gte: from, lte: to } };
    if (req.query.userId) where.userId = Number(req.query.userId);
    if (req.query.entityType) where.entityType = String(req.query.entityType);
    const rows = await prisma.auditLog.findMany({ where, include: { user: { select: { name: true } } }, orderBy: { id: 'desc' }, take: 2000 });
    res.json(rows.map((r) => ({ ...r, userName: r.user?.name ?? 'النظام', user: undefined })));
  }),
);
