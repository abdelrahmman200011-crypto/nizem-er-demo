// واجهة الموبايل: ملخص واحد مُجمَّع لكل شاشة حتى تفتح بسرعة على الإنترنت البطيء.
// كل الأرقام من نفس دوال التقارير (financialSummary) — لا يوجد حساب محاسبي جديد هنا.
// الصلاحيات تُطبَّق في الخادم: العامل يرى مبيعاته والنواقص فقط، والأرباح تتطلب «عرض الأرباح».
import { Router } from 'express';
import { prisma, ah, r2, r3, EPS, userNames, rangeFromQuery, dayKey, startOfDay, endOfDay } from '../lib/core.js';
import { requirePerm, can } from '../lib/auth.js';
import { financialSummary, series, monthKey } from './reports.js';

export const mobileRouter = Router();

const PROFIT_KEYS = ['cogs', 'grossProfit', 'grossMargin', 'netProfit'] as const;

function clean<T extends Record<string, any>>(s: T, showProfit: boolean) {
  const { _raw, ...rest } = s as any;
  if (!showProfit) for (const k of PROFIT_KEYS) delete rest[k];
  return rest;
}

async function lowStockList(limit = 100) {
  const rows = await prisma.product.findMany({
    where: { isActive: true, minStock: { gt: 0 } },
    select: { id: true, name: true, sku: true, barcode: true, shopQty: true, minStock: true, warehouseStock: { select: { packs: true, packSize: true } }, unit: { select: { name: true } }, category: { select: { name: true, color: true } } },
  });
  // النواقص = المحل؛ ومعها هل في المخزن كراتين يُنقل منها
  const low = rows.filter((p) => p.shopQty <= p.minStock + EPS).sort((a, b) => (a.shopQty <= EPS ? 0 : 1) - (b.shopQty <= EPS ? 0 : 1) || a.shopQty / a.minStock - b.shopQty / b.minStock); // النافد أولًا ثم الأقرب للنفاد
  return {
    count: low.length,
    rows: low.slice(0, limit).map((p) => {
      const whPacks = r3(p.warehouseStock.reduce((a, w) => a + Math.max(0, w.packs), 0));
      return { id: p.id, name: p.name, sku: p.sku, stockQty: r3(p.shopQty), minStock: r3(p.minStock), warehousePacks: whPacks, unit: p.unit?.name ?? null, category: p.category?.name ?? null, color: p.category?.color ?? null, out: p.shopQty <= EPS };
    }),
  };
}

mobileRouter.get(
  '/mobile/overview',
  requirePerm('dashboard.view'),
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 0);
    const now = new Date();
    const today = startOfDay(now);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const full = can(req, 'reports.financial');
    const low = await lowStockList();

    if (!full) {
      // العامل: أرقام مبيعاته هو فقط، بدون أرباح أو خزينة أو بيانات زملائه
      const uid = req.user!.id;
      const [t, m, r] = await Promise.all([financialSummary(today, endOfDay(now), uid), financialSummary(monthStart, endOfDay(now), uid), financialSummary(from, to, uid)]);
      const pick = (s: typeof t) => ({ salesCount: s.salesCount, salesTotal: s.salesTotal, returnsCount: s.returnsCount, returnsRefund: s.returnsRefund });
      return res.json({ limited: true, from, to, today: pick(t), month: pick(m), range: pick(r), lowStock: low });
    }

    const showProfit = can(req, 'profit.view');
    const showCash = can(req, 'cashbox.view');
    const [todaySum, monthSum, rangeSum] = await Promise.all([financialSummary(today, endOfDay(now)), financialSummary(monthStart, endOfDay(now)), financialSummary(from, to)]);

    // الرسم البياني: يوميًا لفترة حتى شهرين، شهريًا لما هو أطول. ليوم واحد نعرض آخر 7 أيام
    const days = Math.round((startOfDay(to).getTime() - from.getTime()) / 86400000) + 1;
    let chartFrom = from;
    let chartRaw = rangeSum._raw;
    if (days === 1) {
      chartFrom = startOfDay(new Date(to.getTime() - 6 * 86400000));
      chartRaw = (await financialSummary(chartFrom, to))._raw;
    }
    const monthly = days > 62;
    const keys: string[] = [];
    if (!monthly) for (let d = new Date(chartFrom); d <= to; d = new Date(d.getTime() + 86400000)) keys.push(dayKey(d));
    const chart = series(chartRaw, monthly ? monthKey : dayKey, keys).map((r) => {
      const out: any = { period: r.period, count: r.count, salesTotal: r.salesTotal, netSales: r.netSales, expenses: r.expenses };
      if (showProfit) Object.assign(out, { grossProfit: r.grossProfit, netProfit: r.netProfit });
      return out;
    });

    // أكثر المنتجات مبيعًا في الفترة (بعد خصم المرتجعات)
    const [items, rets] = await Promise.all([
      prisma.saleItem.findMany({ where: { sale: { status: 'COMPLETED', createdAt: { gte: from, lte: to } } }, select: { productId: true, quantity: true, netUnitPrice: true, costSnapshot: true } }),
      prisma.salesReturnItem.findMany({ where: { salesReturn: { createdAt: { gte: from, lte: to } } }, select: { quantity: true, revenueAmount: true, costAmount: true, saleItem: { select: { productId: true } } } }),
    ]);
    const pm = new Map<number, { qty: number; revenue: number; cost: number }>();
    const g = (id: number) => pm.get(id) ?? (pm.set(id, { qty: 0, revenue: 0, cost: 0 }), pm.get(id)!);
    for (const i of items) {
      const r = g(i.productId);
      r.qty += i.quantity;
      r.revenue += i.netUnitPrice * i.quantity;
      r.cost += i.costSnapshot * i.quantity;
    }
    for (const x of rets) {
      const r = g(x.saleItem.productId);
      r.qty -= x.quantity;
      r.revenue -= x.revenueAmount;
      r.cost -= x.costAmount;
    }
    const topIds = [...pm.entries()].filter(([, v]) => v.qty > EPS).sort((a, b) => b[1].qty - a[1].qty).slice(0, 8);
    const topNames = new Map((await prisma.product.findMany({ where: { id: { in: topIds.map(([id]) => id) } }, select: { id: true, name: true, category: { select: { color: true } } } })).map((p) => [p.id, p]));
    const topProducts = topIds.map(([id, v]) => ({
      productId: id,
      name: topNames.get(id)?.name,
      color: topNames.get(id)?.category?.color ?? null,
      qty: r3(v.qty),
      revenue: r2(v.revenue),
      ...(showProfit ? { profit: r2(v.revenue - v.cost) } : {}),
    }));

    // المرتجعات في الفترة
    const names = await userNames();
    const returnRows = await prisma.salesReturn.findMany({
      where: { createdAt: { gte: from, lte: to } },
      include: { sale: { select: { invoiceNumber: true } } },
      orderBy: { id: 'desc' },
      take: 15,
    });
    const returnsAgg = await prisma.salesReturn.aggregate({ where: { createdAt: { gte: from, lte: to } }, _count: true, _sum: { totalRefund: true } });

    // نشاط المستخدمين في الفترة
    const users = await prisma.user.findMany({ where: { isActive: true }, include: { role: true }, orderBy: { id: 'asc' } });
    const employees = await Promise.all(
      users.map(async (u) => {
        const [s, cancelled, r, last] = await Promise.all([
          prisma.sale.aggregate({ where: { userId: u.id, status: 'COMPLETED', createdAt: { gte: from, lte: to } }, _count: true, _sum: { total: true, discount: true } }),
          prisma.sale.count({ where: { userId: u.id, status: 'CANCELLED', createdAt: { gte: from, lte: to } } }),
          prisma.salesReturn.count({ where: { userId: u.id, createdAt: { gte: from, lte: to } } }),
          prisma.auditLog.findFirst({ where: { userId: u.id }, orderBy: { id: 'desc' }, select: { createdAt: true } }),
        ]);
        return { userId: u.id, name: u.name, roleName: u.role.displayName, isOwner: u.role.name === 'owner', salesCount: s._count, salesTotal: r2(s._sum.total ?? 0), discounts: r2(s._sum.discount ?? 0), cancelledCount: cancelled, returnsCount: r, lastActivityAt: last?.createdAt ?? null };
      }),
    );

    let cash: { total: number; boxes: { id: number; name: string; balance: number }[] } | null = null;
    if (showCash) {
      const boxes = await prisma.cashbox.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } });
      const balances = await Promise.all(boxes.map(async (b) => ({ id: b.id, name: b.name, balance: r2((await prisma.cashTransaction.aggregate({ where: { cashboxId: b.id }, _sum: { amount: true } }))._sum.amount ?? 0) })));
      cash = { total: r2(balances.reduce((a, b) => a + b.balance, 0)), boxes: balances };
    }

    res.json({
      limited: false,
      showProfit,
      from,
      to,
      today: clean(todaySum, showProfit),
      month: clean(monthSum, showProfit),
      range: clean(rangeSum, showProfit),
      chart,
      chartGroup: monthly ? 'month' : 'day',
      cash,
      topProducts,
      lowStock: low,
      returns: {
        count: returnsAgg._count,
        total: r2(returnsAgg._sum.totalRefund ?? 0),
        rows: returnRows.map((r) => ({ id: r.id, returnNumber: r.returnNumber, invoiceNumber: r.sale.invoiceNumber, totalRefund: r2(r.totalRefund), reason: r.reason, refundMethod: r.refundMethod, userName: names.get(r.userId) ?? null, createdAt: r.createdAt })),
      },
      employees,
      pendingApprovals: await prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
    });
  }),
);

/** سجل نشاط المستخدمين (للمالك) — آخر العمليات مع اسم الجهاز */
mobileRouter.get(
  '/mobile/activity',
  requirePerm('audit.view'),
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 0);
    const where: any = { createdAt: { gte: from, lte: to } };
    if (req.query.userId) where.userId = Number(req.query.userId);
    const take = Math.min(300, Math.max(1, Number(req.query.limit ?? 150)));
    const rows = await prisma.auditLog.findMany({ where, include: { user: { select: { name: true } } }, orderBy: { id: 'desc' }, take });
    res.json(
      rows.map((r) => {
        let device: string | null = null;
        let summary: string | null = null;
        try {
          const d = r.details ? JSON.parse(r.details) : null;
          if (d && typeof d === 'object') {
            device = typeof d.device === 'string' ? d.device : null;
            summary = d.invoiceNumber ?? d.returnNumber ?? d.name ?? d.reason ?? d.note ?? null;
            if (summary != null) summary = String(summary).slice(0, 80);
          }
        } catch {
          /* تفاصيل نصية قديمة */
        }
        return { id: r.id, userId: r.userId, userName: r.user?.name ?? 'النظام', action: r.action, entityType: r.entityType, entityId: r.entityId, device, summary, createdAt: r.createdAt };
      }),
    );
  }),
);
