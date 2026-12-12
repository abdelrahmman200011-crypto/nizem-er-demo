// حركات المخزون والخزينة وحسابات العملاء والموردين وسجل العمليات.
// كل الدوال هنا تُستدعى داخل معاملة (tx) ولا تحذف أي سجل أبدًا — التصحيح يتم بحركات عكسية.
import { Tx, fail, r2, r3, r4, EPS, prisma } from './core.js';
import { currentContext } from './context.js';

// ───────── سجل العمليات ─────────
export async function audit(
  tx: Tx | typeof prisma,
  userId: number | null | undefined,
  action: string,
  entityType: string,
  entityId?: number | null,
  details?: unknown,
) {
  // الجهاز والعنوان من سياق الطلب يُضافان تلقائيًا (لمعرفة هل العملية من الموبايل أو اللابتوب)
  const ctx = currentContext();
  if (ctx?.device && (details === undefined || (details && typeof details === 'object' && !Array.isArray(details)))) {
    const d = (details ?? {}) as Record<string, unknown>;
    details = { ...d, device: d.device ?? ctx.device, ip: d.ip ?? ctx.ip };
  }
  await tx.auditLog.create({
    data: {
      userId: userId ?? null,
      action,
      entityType,
      entityId: entityId ?? null,
      details: details === undefined ? null : typeof details === 'string' ? details : JSON.stringify(details),
    },
  });
}

// ───────── المخزون (متوسط التكلفة المرجح المتحرك) ─────────
// مكانان: المحل (بالقطعة) والمخزن (كراتين مقفولة لكل حجم). الكمية qty دائمًا بالقطعة.
// قاعدة ثابتة: products.stockQty = shopQty + Σ (packs × packSize) — تُحدَّث في نفس المعاملة مع كل حركة.
export type Location = 'SHOP' | 'WAREHOUSE';

interface MoveBase {
  productId: number;
  qty: number; // موجبة دائمًا، بالقطعة
  type: string;
  refType?: string;
  refId?: number;
  userId?: number;
  note?: string;
  location?: Location; // الافتراضي المحل
  packSize?: number | null; // مطلوب للمخزن
}

/** عدد الكراتين لحركة مخزن — يجب أن يكون عددًا صحيحًا من الكراتين */
function packsOf(m: MoveBase) {
  const size = Number(m.packSize);
  if (!(size > 0)) fail(400, 'حدد حجم الكرتونة (عدد القطع فيها) لحركة المخزن');
  const packs = m.qty / size;
  if (Math.abs(packs - Math.round(packs)) > 1e-6) fail(400, `المخزن يتعامل بالكرتونة الكاملة فقط (${r3(m.qty)} قطعة ليست عددًا صحيحًا من كراتين ${size})`);
  return { size, packs: Math.round(packs) };
}

async function warehouseRow(tx: Tx, productId: number, packSize: number) {
  return tx.warehouseStock.upsert({ where: { productId_packSize: { productId, packSize } }, create: { productId, packSize, packs: 0 }, update: {} });
}

async function writeMovement(tx: Tx, p: { id: number }, m: MoveBase, signedQty: number, cost: number, newQty: number, newAvg: number, wh?: { size: number; packs: number }) {
  await tx.stockMovement.create({
    data: {
      productId: p.id,
      movementType: m.type,
      quantity: r3(signedQty),
      location: m.location ?? 'SHOP',
      packSize: wh?.size ?? null,
      packs: wh ? (signedQty < 0 ? -wh.packs : wh.packs) : null,
      unitCost: r4(cost),
      balanceAfter: newQty,
      avgCostAfter: newAvg,
      referenceType: m.refType,
      referenceId: m.refId,
      userId: m.userId,
      note: m.note,
    },
  });
}

/** وارد للمخزن أو المحل: يعيد حساب متوسط التكلفة إن أُعطيت تكلفة الوحدة */
export async function stockIn(tx: Tx, m: MoveBase & { unitCost?: number | null }) {
  const p = await tx.product.findUnique({ where: { id: m.productId } });
  if (!p) return fail(404, 'المنتج غير موجود');
  const loc = m.location ?? 'SHOP';
  const wh = loc === 'WAREHOUSE' ? packsOf(m) : undefined;
  const oldQty = p.stockQty;
  const newQty = r3(oldQty + m.qty);
  let newAvg = p.avgCost;
  const cost = m.unitCost ?? p.avgCost;
  if (m.unitCost != null) {
    newAvg = oldQty <= 0 ? m.unitCost : (oldQty * p.avgCost + m.qty * m.unitCost) / (oldQty + m.qty);
  }
  newAvg = r4(newAvg);
  if (wh) {
    await warehouseRow(tx, p.id, wh.size);
    await tx.warehouseStock.update({ where: { productId_packSize: { productId: p.id, packSize: wh.size } }, data: { packs: { increment: wh.packs } } });
    await tx.product.update({ where: { id: p.id }, data: { stockQty: newQty, avgCost: newAvg } });
  } else {
    await tx.product.update({ where: { id: p.id }, data: { stockQty: newQty, shopQty: r3(p.shopQty + m.qty), avgCost: newAvg } });
  }
  await writeMovement(tx, p, m, m.qty, cost, newQty, newAvg, wh);
  await checkLowStock(tx, p.id, { create: false });
  return { unitCost: cost, balanceAfter: newQty };
}

/** منصرف من المخزن أو المحل: يمنع الرصيد السالب إلا باستثناء. valueCost للمرتجع للمورد بسعر الشراء */
export async function stockOut(tx: Tx, m: MoveBase & { allowNegative?: boolean; valueCost?: number }) {
  const p = await tx.product.findUnique({ where: { id: m.productId } });
  if (!p) return fail(404, 'المنتج غير موجود');
  const loc = m.location ?? 'SHOP';
  const wh = loc === 'WAREHOUSE' ? packsOf(m) : undefined;
  if (wh) {
    const row = await warehouseRow(tx, p.id, wh.size);
    if (!m.allowNegative && row.packs + 1e-6 < wh.packs) {
      fail(409, `المخزن فيه ${r3(row.packs)} كرتونة (${wh.size} قطعة) فقط من «${p.name}»`, 'INSUFFICIENT_STOCK', { productId: p.id, available: row.packs, requested: wh.packs, location: 'WAREHOUSE', packSize: wh.size });
    }
  } else if (!m.allowNegative && p.shopQty + EPS < m.qty) {
    fail(409, `الكمية المتاحة في المحل من «${p.name}» هي ${r3(p.shopQty)} فقط`, 'INSUFFICIENT_STOCK', {
      productId: p.id,
      available: p.shopQty,
      requested: m.qty,
      location: 'SHOP',
    });
  }
  const newQty = r3(p.stockQty - m.qty);
  let newAvg = p.avgCost;
  const cost = m.valueCost ?? p.avgCost;
  if (m.valueCost != null && newQty > EPS) {
    newAvg = Math.max(0, (p.stockQty * p.avgCost - m.qty * m.valueCost) / newQty);
  }
  newAvg = r4(newAvg);
  if (wh) {
    await tx.warehouseStock.update({ where: { productId_packSize: { productId: p.id, packSize: wh.size } }, data: { packs: { decrement: wh.packs } } });
    await tx.product.update({ where: { id: p.id }, data: { stockQty: newQty, avgCost: newAvg } });
  } else {
    await tx.product.update({ where: { id: p.id }, data: { stockQty: newQty, shopQty: r3(p.shopQty - m.qty), avgCost: newAvg } });
  }
  await writeMovement(tx, p, m, -m.qty, cost, newQty, newAvg, wh);
  await checkLowStock(tx, p.id, { create: true });
  return { unitCost: cost, balanceAfter: newQty };
}

/** نقل بين المخزن والمحل بالكرتونة الكاملة — التكلفة لا تتغير */
export async function transferStock(tx: Tx, t: { productId: number; packSize: number; packs: number; to: Location; userId: number; refId?: number; note?: string }) {
  const qty = r3(t.packs * t.packSize);
  const from: Location = t.to === 'SHOP' ? 'WAREHOUSE' : 'SHOP';
  const base = { productId: t.productId, qty, refType: 'transfer', refId: t.refId, userId: t.userId, note: t.note, packSize: t.packSize };
  await stockOut(tx, { ...base, type: 'TRANSFER_OUT', location: from });
  await stockIn(tx, { ...base, type: 'TRANSFER_IN', location: t.to, unitCost: null });
  return { qty };
}

/**
 * تنبيهات النواقص (منفصلة):
 * - المحل ≤ الحد الأدنى: «انقل من المخزن» إن كان فيه كراتين، وإلا «اطلب من المندوب»
 * - المخزن ≤ حده الأدنى بالكراتين (إن حُدد)
 * لا يُنشأ إلا تنبيه واحد مفتوح لكل نوع، ويُغلق تلقائيًا عند تحسّن الرصيد.
 */
async function checkLowStock(tx: Tx, productId: number, opts: { create: boolean }) {
  const p = await tx.product.findUnique({ where: { id: productId }, include: { warehouseStock: true } });
  if (!p) return;
  const whPacks = p.warehouseStock.reduce((a, w) => a + Math.max(0, w.packs), 0);
  const shopLow = p.minStock > 0 && p.shopQty <= p.minStock + EPS;
  const whLow = p.warehouseMinPacks > 0 && whPacks <= p.warehouseMinPacks + 1e-6;
  const sync = async (type: string, low: boolean, title: string, message: string) => {
    if (!low) {
      await tx.notification.updateMany({ where: { type, entityId: productId, isRead: false }, data: { isRead: true } });
      return;
    }
    if (!opts.create) return;
    const exists = await tx.notification.findFirst({ where: { type, entityId: productId, isRead: false } });
    if (!exists) await tx.notification.create({ data: { type, title, message, entityType: 'product', entityId: productId } });
  };
  await sync(
    'LOW_STOCK',
    shopLow,
    whPacks > 0 ? 'المحل ناقص — انقل من المخزن' : p.shopQty <= 0 ? 'نفاد منتج' : 'منتج وصل لحد إعادة الطلب',
    whPacks > 0
      ? `«${p.name}» — المحل ${r3(p.shopQty)} والحد الأدنى ${p.minStock}، وفي المخزن ${r3(whPacks)} كرتونة`
      : `«${p.name}» — الرصيد الحالي ${r3(p.shopQty)} والحد الأدنى ${p.minStock} — اطلب من المندوب`,
  );
  await sync('LOW_WAREHOUSE', whLow, 'المخزن ناقص', `«${p.name}» — في المخزن ${r3(whPacks)} كرتونة والحد الأدنى ${p.warehouseMinPacks}`);
}

// ───────── الخزينة ─────────
export async function cashboxBalance(tx: Tx | typeof prisma, cashboxId: number, before?: Date) {
  const agg = await tx.cashTransaction.aggregate({
    where: { cashboxId, ...(before ? { createdAt: { lt: before } } : {}) },
    _sum: { amount: true },
  });
  return r2(agg._sum.amount ?? 0);
}

export async function cashTx(
  tx: Tx,
  t: {
    cashboxId: number;
    type: string;
    amount: number; // موجب داخل، سالب خارج
    refType?: string;
    refId?: number;
    userId?: number;
    note?: string;
    checkBalance?: boolean;
  },
) {
  const amount = r2(t.amount);
  if (Math.abs(amount) < 0.005) return null;
  if (amount < 0 && t.checkBalance !== false) {
    const box = await tx.cashbox.findUnique({ where: { id: t.cashboxId } });
    const bal = await cashboxBalance(tx, t.cashboxId);
    if (bal + amount < -EPS) {
      fail(409, `رصيد «${box?.name ?? 'الخزينة'}» غير كافٍ (الرصيد ${bal})`, 'INSUFFICIENT_CASH', { balance: bal });
    }
  }
  return tx.cashTransaction.create({
    data: {
      cashboxId: t.cashboxId,
      transactionType: t.type,
      amount,
      referenceType: t.refType,
      referenceId: t.refId,
      userId: t.userId,
      note: t.note,
    },
  });
}

export async function methodToCashbox(tx: Tx, paymentMethodId: number) {
  const m = await tx.paymentMethod.findUnique({ where: { id: paymentMethodId } });
  if (!m || !m.isActive) return fail(400, 'طريقة الدفع غير صحيحة');
  return m;
}

// ───────── العملاء ─────────
export async function customerBalance(tx: Tx | typeof prisma, customerId: number) {
  const agg = await tx.customerTransaction.aggregate({ where: { customerId }, _sum: { amount: true } });
  return r2(agg._sum.amount ?? 0);
}
export async function customerTx(
  tx: Tx,
  t: { customerId: number; type: string; amount: number; refType?: string; refId?: number; userId?: number; note?: string },
) {
  if (Math.abs(t.amount) < 0.005) return null;
  return tx.customerTransaction.create({
    data: { customerId: t.customerId, type: t.type, amount: r2(t.amount), referenceType: t.refType, referenceId: t.refId, userId: t.userId, note: t.note },
  });
}

// ───────── الموردون ─────────
export async function supplierBalance(tx: Tx | typeof prisma, supplierId: number) {
  const agg = await tx.supplierTransaction.aggregate({ where: { supplierId }, _sum: { amount: true } });
  return r2(agg._sum.amount ?? 0);
}
export async function supplierTx(
  tx: Tx,
  t: { supplierId: number; type: string; amount: number; refType?: string; refId?: number; userId?: number; note?: string },
) {
  if (Math.abs(t.amount) < 0.005) return null;
  return tx.supplierTransaction.create({
    data: { supplierId: t.supplierId, type: t.type, amount: r2(t.amount), referenceType: t.refType, referenceId: t.refId, userId: t.userId, note: t.note },
  });
}
