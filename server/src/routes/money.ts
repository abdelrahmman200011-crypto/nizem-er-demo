import { Router } from 'express';
import { z } from 'zod';
import { prisma, ah, fail, parse, inTx, zStr, zOptStr, zMoney, zId, zOptId, r2, EPS, userNames, rangeFromQuery, startOfDay, endOfDay, parseDate } from '../lib/core.js';
import { requireAuth, requirePerm, can } from '../lib/auth.js';
import { audit, cashTx, cashboxBalance, customerTx, customerBalance, methodToCashbox } from '../lib/ledger.js';

export const moneyRouter = Router();

// ═════════ العملاء ═════════
moneyRouter.get(
  '/customers',
  requirePerm('customers.view', 'sales.create'),
  ah(async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const where: any = {};
    if (q) where.OR = [{ name: { contains: q } }, { phone: { contains: q } }];
    if (req.query.active !== 'all') where.isActive = true;
    const customers = await prisma.customer.findMany({ where, orderBy: { name: 'asc' }, take: 1000 });
    const showDebts = can(req, 'customers.debts');
    let bal = new Map<number, { balance: number; debit: number; credit: number }>();
    if (showDebts) {
      const txs = await prisma.customerTransaction.findMany({ where: { customerId: { in: customers.map((c) => c.id) } }, select: { customerId: true, amount: true } });
      for (const t of txs) {
        const cur = bal.get(t.customerId) ?? { balance: 0, debit: 0, credit: 0 };
        cur.balance += t.amount;
        if (t.amount > 0) cur.debit += t.amount;
        else cur.credit -= t.amount;
        bal.set(t.customerId, cur);
      }
    }
    let rows = customers.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      address: c.address,
      notes: c.notes,
      isActive: c.isActive,
      creditEnabled: c.creditEnabled,
      creditLimit: c.creditLimit,
      isWholesale: c.isWholesale,
      ...(showDebts ? { balance: r2(bal.get(c.id)?.balance ?? 0), totalDebit: r2(bal.get(c.id)?.debit ?? 0), totalPaid: r2(bal.get(c.id)?.credit ?? 0) } : {}),
    }));
    if (req.query.withDebt === '1' && showDebts) rows = rows.filter((r: any) => r.balance > EPS);
    res.json(rows);
  }),
);

const customerBody = z.object({
  name: zStr.min(2, 'اسم العميل مطلوب'),
  phone: zOptStr,
  address: zOptStr,
  notes: zOptStr,
  creditEnabled: z.boolean().default(false),
  creditLimit: zMoney.default(0),
  isWholesale: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

moneyRouter.post(
  '/customers',
  requirePerm('customers.manage'),
  ah(async (req, res) => {
    const b = parse(customerBody.extend({ openingBalance: zMoney.default(0) }), req.body);
    const c = await inTx(async (tx) => {
      const { openingBalance, ...data } = b;
      const c = await tx.customer.create({ data });
      if (openingBalance > 0) await customerTx(tx, { customerId: c.id, type: 'OPENING', amount: openingBalance, userId: req.user!.id, note: 'رصيد افتتاحي' });
      await audit(tx, req.user!.id, 'CREATE', 'customer', c.id, b);
      return c;
    });
    res.json({ id: c.id, name: c.name });
  }),
);

moneyRouter.put(
  '/customers/:id',
  requirePerm('customers.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(customerBody, req.body);
    await prisma.customer.update({ where: { id }, data: b });
    await audit(prisma, req.user!.id, 'UPDATE', 'customer', id, b);
    res.json({ ok: true });
  }),
);

const CTYPE: Record<string, string> = { OPENING: 'رصيد افتتاحي', SALE_CREDIT: 'فاتورة آجلة', PAYMENT: 'تحصيل', RETURN: 'مرتجع', SALE_CANCEL: 'إلغاء فاتورة' };

moneyRouter.get(
  '/customers/:id/statement',
  requirePerm('customers.debts'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const customer = await prisma.customer.findUnique({ where: { id } });
    if (!customer) fail(404, 'العميل غير موجود');
    const names = await userNames();
    const txs = await prisma.customerTransaction.findMany({ where: { customerId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    let running = 0;
    const rows = txs.map((t) => {
      running = r2(running + t.amount);
      return { id: t.id, type: t.type, typeName: CTYPE[t.type] ?? t.type, debit: t.amount > 0 ? t.amount : 0, credit: t.amount < 0 ? -t.amount : 0, balance: running, note: t.note, referenceType: t.referenceType, referenceId: t.referenceId, userName: t.userId ? names.get(t.userId) : null, createdAt: t.createdAt };
    });
    const sales = await prisma.sale.findMany({ where: { customerId: id }, orderBy: { id: 'desc' }, take: 100, select: { id: true, invoiceNumber: true, total: true, paid: true, due: true, status: true, createdAt: true } });
    res.json({ customer, balance: running, rows, sales });
  }),
);

/** UC-05: تحصيل دين — يقلل المديونية ويزيد الخزينة، وليس ربحًا جديدًا */
moneyRouter.post(
  '/customers/:id/payments',
  requirePerm('customers.collect'),
  ah(async (req, res) => {
    const customerId = parse(zId, req.params.id);
    const b = parse(z.object({ amount: zMoney.refine((n) => n > 0, 'المبلغ مطلوب'), paymentMethodId: zId, note: zOptStr }), req.body);
    const r = await inTx(async (tx) => {
      const bal = await customerBalance(tx, customerId);
      if (b.amount > bal + EPS) fail(400, `المبلغ أكبر من مديونية العميل (${bal})`);
      const m = await methodToCashbox(tx, b.paymentMethodId);
      const pay = await tx.customerPayment.create({ data: { customerId, amount: r2(b.amount), paymentMethodId: m.id, cashboxId: m.cashboxId, userId: req.user!.id, note: b.note } });
      await cashTx(tx, { cashboxId: m.cashboxId, type: 'CUSTOMER_PAYMENT', amount: b.amount, refType: 'customer_payment', refId: pay.id, userId: req.user!.id, note: b.note ?? undefined });
      await customerTx(tx, { customerId, type: 'PAYMENT', amount: -b.amount, refType: 'customer_payment', refId: pay.id, userId: req.user!.id, note: b.note ?? `تحصيل - ${m.name}` });
      await audit(tx, req.user!.id, 'CREATE', 'customer_payment', pay.id, { customerId, amount: b.amount });
      return { id: pay.id, newBalance: r2(bal - b.amount) };
    });
    res.json(r);
  }),
);

// ═════════ طرق الدفع والخزائن ═════════
moneyRouter.get(
  '/payment-methods',
  ah(async (req, res) => {
    const all = req.query.all === '1' && can(req, 'settings.manage');
    res.json(await prisma.paymentMethod.findMany({ where: all ? {} : { isActive: true }, include: { cashbox: { select: { name: true } } }, orderBy: { id: 'asc' } }));
  }),
);
moneyRouter.post(
  '/payment-methods',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ name: zStr.min(2), code: zStr.min(2).regex(/^[a-z0-9_]+$/), cashboxId: zId, isActive: z.boolean().default(true) }), req.body);
    const m = await prisma.paymentMethod.create({ data: b });
    await audit(prisma, req.user!.id, 'CREATE', 'payment_method', m.id, b);
    res.json(m);
  }),
);
moneyRouter.put(
  '/payment-methods/:id',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ name: zStr.min(2), cashboxId: zId, isActive: z.boolean() }), req.body);
    if (!b.isActive) {
      const m = await prisma.paymentMethod.findUniqueOrThrow({ where: { id } });
      if (m.code === 'cash') fail(400, 'لا يمكن إيقاف الدفع النقدي');
    }
    await prisma.paymentMethod.update({ where: { id }, data: b });
    await audit(prisma, req.user!.id, 'UPDATE', 'payment_method', id, b);
    res.json({ ok: true });
  }),
);

moneyRouter.get(
  '/cashboxes',
  requirePerm('cashbox.view', 'settings.manage'),
  ah(async (_req, res) => {
    const boxes = await prisma.cashbox.findMany({ orderBy: { id: 'asc' } });
    res.json(await Promise.all(boxes.map(async (b) => ({ ...b, balance: await cashboxBalance(prisma, b.id) }))));
  }),
);
moneyRouter.post(
  '/cashboxes',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ name: zStr.min(2), isCash: z.boolean().default(false) }), req.body);
    const box = await prisma.cashbox.create({ data: b });
    await audit(prisma, req.user!.id, 'CREATE', 'cashbox', box.id, b);
    res.json(box);
  }),
);

export const CASH_TYPES: Record<string, { name: string; group: 'receipts' | 'payments' | 'expenses' | 'withdrawals' | 'other' }> = {
  OPENING: { name: 'رصيد افتتاحي', group: 'other' },
  SALE: { name: 'مبيعات', group: 'receipts' },
  CUSTOMER_PAYMENT: { name: 'تحصيل من عميل', group: 'receipts' },
  SUPPLIER_REFUND: { name: 'استرداد من مورد', group: 'receipts' },
  DEPOSIT: { name: 'إيداع / رأس مال', group: 'receipts' },
  TRANSFER_IN: { name: 'تحويل وارد', group: 'other' },
  SALE_RETURN: { name: 'مرتجع مبيعات', group: 'payments' },
  SALE_CANCEL: { name: 'إلغاء فاتورة', group: 'payments' },
  SUPPLIER_PAYMENT: { name: 'سداد مورد', group: 'payments' },
  EXPENSE: { name: 'مصروف', group: 'expenses' },
  EXPENSE_VOID: { name: 'إلغاء مصروف', group: 'expenses' },
  WITHDRAWAL: { name: 'سحب شخصي', group: 'withdrawals' },
  TRANSFER_OUT: { name: 'تحويل صادر', group: 'other' },
  CLOSING_DIFF: { name: 'فرق إغلاق (عجز/زيادة)', group: 'other' },
};

function summarize(rows: { transactionType: string; amount: number }[]) {
  const s = { receipts: 0, payments: 0, expenses: 0, withdrawals: 0, other: 0, totalIn: 0, totalOut: 0 };
  for (const r of rows) {
    const g = CASH_TYPES[r.transactionType]?.group ?? 'other';
    if (g === 'payments' || g === 'expenses' || g === 'withdrawals') (s as any)[g] += -r.amount;
    else (s as any)[g] += r.amount;
    if (r.amount > 0) s.totalIn += r.amount;
    else s.totalOut += -r.amount;
  }
  for (const k of Object.keys(s)) (s as any)[k] = r2((s as any)[k]);
  return s;
}

/** شاشة الخزينة اليومية: رصيد البداية، المقبوضات، المدفوعات، المصروفات، السحوبات، رصيد النهاية */
moneyRouter.get(
  '/cash/day',
  requirePerm('cashbox.view'),
  ah(async (req, res) => {
    const day = parseDate(req.query.date, new Date());
    const from = startOfDay(day);
    const to = endOfDay(day);
    const cashboxId = req.query.cashboxId ? Number(req.query.cashboxId) : (await prisma.cashbox.findFirstOrThrow({ where: { isCash: true }, orderBy: { id: 'asc' } })).id;
    const opening = await cashboxBalance(prisma, cashboxId, from);
    const names = await userNames();
    const rows = await prisma.cashTransaction.findMany({ where: { cashboxId, createdAt: { gte: from, lte: to } }, orderBy: { id: 'asc' } });
    const s = summarize(rows);
    res.json({
      cashboxId,
      date: from,
      opening,
      ...s,
      closing: r2(opening + rows.reduce((a, r) => a + r.amount, 0)),
      rows: rows.map((r) => ({ id: r.id, type: r.transactionType, typeName: CASH_TYPES[r.transactionType]?.name ?? r.transactionType, amount: r.amount, note: r.note, referenceType: r.referenceType, referenceId: r.referenceId, userName: r.userId ? names.get(r.userId) : null, createdAt: r.createdAt })),
    });
  }),
);

moneyRouter.post(
  '/cash/movements',
  requirePerm('cashbox.manage'),
  ah(async (req, res) => {
    const b = parse(
      z.object({ type: z.enum(['WITHDRAWAL', 'DEPOSIT', 'TRANSFER']), cashboxId: zId, toCashboxId: zOptId, amount: zMoney.refine((n) => n > 0, 'المبلغ مطلوب'), note: zOptStr }),
      req.body,
    );
    await inTx(async (tx) => {
      const uid = req.user!.id;
      if (b.type === 'WITHDRAWAL') await cashTx(tx, { cashboxId: b.cashboxId, type: 'WITHDRAWAL', amount: -b.amount, userId: uid, note: b.note ?? 'سحب شخصي' });
      if (b.type === 'DEPOSIT') await cashTx(tx, { cashboxId: b.cashboxId, type: 'DEPOSIT', amount: b.amount, userId: uid, note: b.note ?? 'إيداع' });
      if (b.type === 'TRANSFER') {
        if (!b.toCashboxId || b.toCashboxId === b.cashboxId) fail(400, 'اختر خزينة مختلفة للتحويل إليها');
        const out = await cashTx(tx, { cashboxId: b.cashboxId, type: 'TRANSFER_OUT', amount: -b.amount, userId: uid, note: b.note ?? undefined });
        await cashTx(tx, { cashboxId: b.toCashboxId!, type: 'TRANSFER_IN', amount: b.amount, userId: uid, note: b.note ?? undefined, refType: 'cash_transaction', refId: out?.id });
      }
      await audit(tx, uid, b.type, 'cashbox', b.cashboxId, b);
    });
    res.json({ ok: true });
  }),
);

// ───────── UC-08: إغلاق اليوم ─────────
async function closingPreview(cashboxId: number) {
  const last = await prisma.cashSession.findFirst({ where: { cashboxId }, orderBy: { closedAt: 'desc' } });
  const sod = startOfDay();
  const since = last && last.closedAt > sod ? last.closedAt : sod;
  const opening = await cashboxBalance(prisma, cashboxId, since);
  const rows = await prisma.cashTransaction.findMany({ where: { cashboxId, createdAt: { gte: since } } });
  const s = summarize(rows);
  const byType: Record<string, number> = {};
  for (const r of rows) byType[r.transactionType] = r2((byType[r.transactionType] ?? 0) + r.amount);
  const sales = await prisma.sale.findMany({ where: { createdAt: { gte: since }, status: 'COMPLETED' }, select: { total: true, paid: true, due: true } });
  const expected = await cashboxBalance(prisma, cashboxId);
  return {
    cashboxId,
    since,
    opening,
    ...s,
    byType: Object.entries(byType).map(([type, amount]) => ({ type, typeName: CASH_TYPES[type]?.name ?? type, amount })),
    salesCount: sales.length,
    salesTotal: r2(sales.reduce((a, x) => a + x.total, 0)),
    salesCredit: r2(sales.reduce((a, x) => a + x.due, 0)),
    expected,
    lastClosing: last,
  };
}

moneyRouter.get(
  '/cash/closing/preview',
  requirePerm('shifts.manage'),
  ah(async (req, res) => {
    const cashboxId = req.query.cashboxId ? Number(req.query.cashboxId) : (await prisma.cashbox.findFirstOrThrow({ where: { isCash: true }, orderBy: { id: 'asc' } })).id;
    res.json(await closingPreview(cashboxId));
  }),
);

moneyRouter.post(
  '/cash/closing',
  requirePerm('shifts.manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ cashboxId: zId, actualAmount: zMoney, reason: zOptStr }), req.body);
    const p = await closingPreview(b.cashboxId);
    const diff = r2(b.actualAmount - p.expected);
    if (Math.abs(diff) > EPS && !b.reason) fail(400, `يوجد ${diff < 0 ? 'عجز' : 'زيادة'} بقيمة ${Math.abs(diff)} — اكتب السبب`);
    const session = await inTx(async (tx) => {
      // تسجيل الفرق كحركة خزينة حتى يطابق رصيد النظام النقدية الفعلية
      if (Math.abs(diff) > EPS) await cashTx(tx, { cashboxId: b.cashboxId, type: 'CLOSING_DIFF', amount: diff, userId: req.user!.id, note: b.reason ?? undefined, checkBalance: false });
      const s = await tx.cashSession.create({
        data: {
          cashboxId: b.cashboxId,
          userId: req.user!.id,
          openingAmount: p.opening,
          totalIn: p.totalIn,
          totalOut: p.totalOut,
          expectedAmount: p.expected,
          closingAmount: b.actualAmount,
          difference: diff,
          diffReason: b.reason,
          salesCount: p.salesCount,
          salesTotal: p.salesTotal,
          openedAt: p.since,
        },
      });
      await audit(tx, req.user!.id, 'CLOSE_DAY', 'cash_session', s.id, { expected: p.expected, actual: b.actualAmount, diff });
      return s;
    });
    res.json(session);
  }),
);

moneyRouter.get(
  '/cash/closings',
  requirePerm('shifts.manage', 'reports.financial'),
  ah(async (_req, res) => {
    const names = await userNames();
    const rows = await prisma.cashSession.findMany({ orderBy: { id: 'desc' }, take: 200 });
    const boxes = new Map((await prisma.cashbox.findMany()).map((b) => [b.id, b.name]));
    res.json(rows.map((r) => ({ ...r, userName: names.get(r.userId), cashboxName: boxes.get(r.cashboxId) })));
  }),
);

// ═════════ المصروفات ═════════
moneyRouter.get(
  '/expense-categories',
  requirePerm('expenses.create', 'expenses.view'),
  ah(async (_req, res) => res.json(await prisma.expenseCategory.findMany({ orderBy: { id: 'asc' } }))),
);
moneyRouter.post(
  '/expense-categories',
  requirePerm('settings.manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ name: zStr.min(2) }), req.body);
    res.json(await prisma.expenseCategory.create({ data: b }));
  }),
);

moneyRouter.get(
  '/expenses',
  requirePerm('expenses.view'),
  ah(async (req, res) => {
    const { from, to } = rangeFromQuery(req.query, 30);
    const where: any = { createdAt: { gte: from, lte: to } };
    if (req.query.categoryId) where.categoryId = Number(req.query.categoryId);
    const names = await userNames();
    const rows = await prisma.expense.findMany({ where, include: { category: true }, orderBy: { id: 'desc' } });
    res.json(rows.map((e) => ({ ...e, categoryName: e.category.name, userName: names.get(e.userId), voidedByName: e.voidedBy ? names.get(e.voidedBy) : null })));
  }),
);

/** UC-06 */
moneyRouter.post(
  '/expenses',
  requirePerm('expenses.create'),
  ah(async (req, res) => {
    const b = parse(z.object({ categoryId: zId, amount: zMoney.refine((n) => n > 0, 'المبلغ مطلوب'), description: zStr.min(2, 'اكتب وصف المصروف'), paymentMethodId: zId }), req.body);
    const e = await inTx(async (tx) => {
      const m = await methodToCashbox(tx, b.paymentMethodId);
      const e = await tx.expense.create({ data: { categoryId: b.categoryId, amount: r2(b.amount), description: b.description, cashboxId: m.cashboxId, paymentMethodId: m.id, userId: req.user!.id } });
      await cashTx(tx, { cashboxId: m.cashboxId, type: 'EXPENSE', amount: -b.amount, refType: 'expense', refId: e.id, userId: req.user!.id, note: b.description });
      await audit(tx, req.user!.id, 'CREATE', 'expense', e.id, b);
      return e;
    });
    res.json({ id: e.id });
  }),
);

moneyRouter.post(
  '/expenses/:id/void',
  requirePerm('cashbox.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const { reason } = parse(z.object({ reason: zStr.min(3, 'اكتب سبب الإلغاء') }), req.body);
    await inTx(async (tx) => {
      const e = await tx.expense.findUnique({ where: { id } });
      if (!e || e.isVoided) fail(400, 'المصروف غير موجود أو ملغى');
      await tx.expense.update({ where: { id }, data: { isVoided: true, voidReason: reason, voidedBy: req.user!.id } });
      await cashTx(tx, { cashboxId: e!.cashboxId, type: 'EXPENSE_VOID', amount: e!.amount, refType: 'expense', refId: id, userId: req.user!.id, note: `إلغاء: ${reason}` });
      await audit(tx, req.user!.id, 'VOID', 'expense', id, { reason });
    });
    res.json({ ok: true });
  }),
);
