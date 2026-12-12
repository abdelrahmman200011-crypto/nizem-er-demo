import { Router, Request } from 'express';
import { z } from 'zod';
import { prisma, ah, fail, parse, inTx, zStr, zOptStr, zMoney, zId, zOptId, nextNumber, r3, userNames, EPS } from '../lib/core.js';
import { requireAuth, requirePerm, can } from '../lib/auth.js';
import { audit, stockIn, stockOut, transferStock } from '../lib/ledger.js';
import { resolveColor, isHexColor, defaultColorFor } from '../lib/colors.js';
import { imageExists, isSafeImageName } from '../lib/images.js';
import { matches } from '../lib/arabic.js';
import { assertCodeFree, findProductByCode, normalizeCode, productInclude, validCheckDigit } from '../lib/barcodes.js';

export const productsRouter = Router();

/** يُخفي التكلفة عن من لا يملك صلاحية عرضها */
export function productJson(req: Request, p: any) {
  const showCost = can(req, 'products.view_cost');
  const out: any = {
    id: p.id,
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    categoryId: p.categoryId,
    categoryName: p.category?.name ?? null,
    categoryColor: resolveColor(p.category),
    imagePath: p.imagePath ?? null,
    unitId: p.unitId,
    unitName: p.unit?.name ?? 'قطعة',
    sellingPrice: p.sellingPrice,
    wholesalePrice: p.wholesalePrice ?? null,
    stockQty: p.stockQty,
    shopQty: p.shopQty,
    minStock: p.minStock,
    warehouseMinPacks: p.warehouseMinPacks,
    expiryDate: p.expiryDate,
    isActive: p.isActive,
    notes: p.notes,
    lowStock: p.minStock > 0 && p.shopQty <= p.minStock + EPS,
    createdAt: p.createdAt,
  };
  if (p.warehouseStock) {
    out.warehouse = p.warehouseStock.filter((w: any) => Math.abs(w.packs) > 1e-6).map((w: any) => ({ packSize: w.packSize, packs: w.packs }));
    out.warehousePacks = r3(out.warehouse.reduce((a: number, w: any) => a + w.packs, 0));
    out.warehouseQty = r3(out.warehouse.reduce((a: number, w: any) => a + w.packs * w.packSize, 0));
  }
  if (p.packages) {
    out.packages = p.packages.map((k: any) => ({
      id: k.id,
      name: k.name,
      pieces: k.pieces,
      supplierId: k.supplierId,
      barcode: k.barcode,
      sellPrice: k.sellPrice,
      price: k.sellPrice ?? Math.round(k.pieces * p.sellingPrice * 100) / 100,
    }));
  }
  if (p.extraBarcodes) out.extraBarcodes = p.extraBarcodes.map((b: any) => b.code);
  if (showCost) {
    out.purchasePrice = p.purchasePrice;
    out.avgCost = p.avgCost;
    out.stockValue = Math.max(0, p.stockQty) * p.avgCost;
  }
  return out;
}

// ───────── التصنيفات والوحدات ─────────
productsRouter.get(
  '/categories',
  ah(async (_req, res) => {
    const cats = await prisma.category.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { products: true } } } });
    res.json(cats.map((c) => ({ id: c.id, name: c.name, parentId: c.parentId, color: resolveColor(c), defaultColor: defaultColorFor(c.name), customColor: c.color, productsCount: c._count.products })));
  }),
);
productsRouter.post(
  '/categories',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ name: zStr.min(1), parentId: zOptId, color: z.string().refine(isHexColor, 'لون غير صالح').nullable().optional() }), req.body);
    const c = await prisma.category.create({ data: { name: b.name, parentId: b.parentId ?? null, color: b.color ?? null } });
    await audit(prisma, req.user!.id, 'CREATE', 'category', c.id, b);
    res.json(c);
  }),
);
productsRouter.put(
  '/categories/:id',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ name: zStr.min(1), parentId: zOptId, color: z.string().refine(isHexColor, 'لون غير صالح').nullable().optional() }), req.body);
    if (b.parentId === id) fail(400, 'لا يمكن أن يكون التصنيف أبًا لنفسه');
    // color غير مرسل = بدون تغيير، null = العودة للون الافتراضي
    await prisma.category.update({ where: { id }, data: { name: b.name, parentId: b.parentId ?? null, ...(b.color !== undefined ? { color: b.color } : {}) } });
    await audit(prisma, req.user!.id, 'UPDATE', 'category', id, b);
    res.json({ ok: true });
  }),
);
productsRouter.delete(
  '/categories/:id',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const used = await prisma.product.count({ where: { categoryId: id } });
    const kids = await prisma.category.count({ where: { parentId: id } });
    if (used || kids) fail(400, 'لا يمكن حذف تصنيف مرتبط بمنتجات أو تصنيفات فرعية');
    await prisma.category.delete({ where: { id } });
    await audit(prisma, req.user!.id, 'DELETE', 'category', id);
    res.json({ ok: true });
  }),
);
productsRouter.get(
  '/units',
  ah(async (_req, res) => res.json(await prisma.unit.findMany({ orderBy: { id: 'asc' } }))),
);
productsRouter.post(
  '/units',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ name: zStr.min(1) }), req.body);
    res.json(await prisma.unit.create({ data: { name: b.name } }));
  }),
);

// ───────── المنتجات ─────────
productsRouter.get(
  '/products',
  requirePerm('products.view', 'sales.create'),
  ah(async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const status = String(req.query.status ?? 'active');
    const where: any = {};
    if (status === 'active') where.isActive = true;
    if (status === 'inactive') where.isActive = false;
    if (req.query.categoryId) where.categoryId = Number(req.query.categoryId);
    const limit = Math.min(Number(req.query.limit ?? 1000), 2000);
    let products = await prisma.product.findMany({
      where,
      include: { category: true, unit: true, packages: productInclude.packages, warehouseStock: true },
      orderBy: { name: 'asc' },
      take: q ? undefined : limit,
    });
    // بحث عربي متسامح (أ/ا، ة/ه، ى/ي…) والكلمات بأي ترتيب
    if (q) products = products.filter((p) => p.barcode === q || p.sku === q || matches(q, p.name, p.sku, p.barcode)).slice(0, limit);
    if (req.query.lowStock === '1') products = products.filter((p) => p.minStock > 0 && p.shopQty <= p.minStock + EPS);
    res.json(products.map((p) => productJson(req, p)));
  }),
);

/** بحث دقيق بالباركود أو الكود الداخلي — يستخدمه قارئ الباركود في الكاشير */
productsRouter.get(
  '/products/lookup',
  requirePerm('products.view', 'sales.create'),
  ah(async (req, res) => {
    const code = normalizeCode(req.query.code);
    if (!code) fail(400, 'أدخل الباركود أو الكود');
    // يشمل الباركودات الإضافية المربوطة من الموبايل
    const hit = await findProductByCode(prisma, code);
    const p = hit?.product;
    if (!p) fail(404, `المنتج غير مسجل: ${code}`, 'PRODUCT_NOT_FOUND');
    if (hit!.package) {
      if (!p!.isActive) fail(409, `المنتج «${p!.name}» موقوف ولا يمكن بيعه`, 'PRODUCT_INACTIVE');
      return res.json({ ...productJson(req, p), scannedPackage: hit!.package });
    }
    if (!p!.isActive) fail(409, `المنتج «${p!.name}» موقوف ولا يمكن بيعه`, 'PRODUCT_INACTIVE');
    res.json(productJson(req, p));
  }),
);

// ───────── ماسح الباركود (الموبايل) ─────────
/** نتيجة المسح: المنتج إن وُجد (حتى لو موقوف)، أو «غير مسجل» مع ما يُسمح للمستخدم بفعله */
productsRouter.get(
  '/products/scan',
  requirePerm('products.view', 'sales.create', 'inventory.adjust'),
  ah(async (req, res) => {
    const code = normalizeCode(req.query.code);
    if (!code) fail(400, 'أدخل الباركود');
    if (code.length > 64) fail(400, 'الباركود أطول من المسموح');
    const hit = await findProductByCode(prisma, code);
    const canManage = can(req, 'products.manage');
    if (!hit) return res.json({ found: false, code, checkDigitOk: validCheckDigit(code), canLink: canManage, canCreate: canManage });
    res.json({ found: true, code, matchedBy: hit.matchedBy, package: hit.package ?? null, product: productJson(req, hit.product), canLink: canManage });
  }),
);

/** ربط باركود بمنتج موجود: يصبح الأساسي إن لم يكن للمنتج باركود، وإلا يُضاف كباركود إضافي */
productsRouter.post(
  '/products/:id/barcodes',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const code = normalizeCode(parse(z.object({ code: zStr.min(1).max(64) }), req.body).code);
    if (validCheckDigit(code) === false) fail(400, 'الباركود غير صحيح (رقم التحقق لا يطابق) — امسحه مرة أخرى');
    const result = await inTx(async (tx) => {
      const p = await tx.product.findUnique({ where: { id }, include: { extraBarcodes: true } });
      if (!p) fail(404, 'المنتج غير موجود');
      if (p!.barcode === code || p!.extraBarcodes.some((b) => b.code === code)) return { already: true, primary: p!.barcode === code };
      await assertCodeFree(tx, code, id);
      let primary = false;
      if (!p!.barcode) {
        await tx.product.update({ where: { id }, data: { barcode: code } });
        primary = true;
      } else {
        await tx.productBarcode.create({ data: { productId: id, code, createdBy: req.user!.id } });
      }
      await audit(tx, req.user!.id, 'LINK_BARCODE', 'product', id, { name: p!.name, code, primary });
      return { already: false, primary };
    });
    res.json({ ok: true, ...result });
  }),
);

/** فك ربط باركود إضافي (الباركود الأساسي يُعدَّل من شاشة المنتج) */
productsRouter.delete(
  '/products/:id/barcodes/:code',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const code = normalizeCode(req.params.code);
    const row = await prisma.productBarcode.findFirst({ where: { productId: id, code } });
    if (!row) fail(404, 'هذا الباركود ليس باركودًا إضافيًا لهذا المنتج');
    await prisma.productBarcode.delete({ where: { id: row!.id } });
    await audit(prisma, req.user!.id, 'UNLINK_BARCODE', 'product', id, { code });
    res.json({ ok: true });
  }),
);

/** العامل وجد باركود غير مسجل: يُبلَّغ صاحب المحل (مرة واحدة لكل باركود حتى يُقرأ التنبيه) */
productsRouter.post(
  '/products/scan/report',
  requirePerm('products.view', 'sales.create', 'inventory.adjust'),
  ah(async (req, res) => {
    const code = normalizeCode(parse(z.object({ code: zStr.min(1).max(64) }), req.body).code);
    if (await findProductByCode(prisma, code)) return res.json({ ok: true, exists: true });
    const dup = await prisma.notification.findFirst({ where: { type: 'UNKNOWN_BARCODE', isRead: false, message: { contains: code } } });
    if (!dup) {
      await prisma.notification.create({
        data: { type: 'UNKNOWN_BARCODE', title: 'باركود غير مسجل', message: `${req.user!.name} مسح الباركود ${code} ولم يجد له منتجًا — سجّله أو اربطه بمنتج موجود`, audience: 'owner' },
      });
      await audit(prisma, req.user!.id, 'REPORT_BARCODE', 'product', null, { code });
    }
    res.json({ ok: true, duplicate: !!dup });
  }),
);

productsRouter.get(
  '/products/:id',
  requirePerm('products.view'),
  ah(async (req, res) => {
    const p = await prisma.product.findUnique({ where: { id: parse(zId, req.params.id) }, include: productInclude });
    if (!p) fail(404, 'المنتج غير موجود');
    res.json(productJson(req, p));
  }),
);

const productBody = z.object({
  name: zStr.min(2, 'اسم المنتج مطلوب'),
  sku: zOptStr,
  barcode: zOptStr,
  categoryId: zOptId,
  unitId: zOptId,
  purchasePrice: zMoney.default(0),
  sellingPrice: zMoney,
  wholesalePrice: zMoney.nullable().optional(),
  minStock: z.coerce.number().min(0).default(0),
  warehouseMinPacks: z.coerce.number().min(0).default(0),
  expiryDate: zOptStr,
  isActive: z.boolean().default(true),
  notes: zOptStr,
  openingQty: z.coerce.number().min(0).optional(),
  // اسم ملف الصورة داخل مجلد الصور. غير مرسل = بدون تغيير، null = إزالة الصورة من المنتج (الملف لا يُحذف)
  imagePath: z.string().nullable().optional(),
});

/** يتحقق من صورة جديدة اختيرت للمنتج */
function checkImage(imagePath: string | null | undefined, previous: string | null = null) {
  if (imagePath == null || imagePath === previous) return;
  if (!isSafeImageName(imagePath)) fail(400, 'اسم ملف الصورة غير صالح');
  if (!imageExists(imagePath)) fail(400, 'الصورة غير موجودة في مجلد صور المنتجات');
}

productsRouter.post(
  '/products',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const b = parse(productBody, req.body);
    checkImage(b.imagePath);
    if (b.barcode) b.barcode = normalizeCode(b.barcode);
    const p = await inTx(async (tx) => {
      if (b.barcode) await assertCodeFree(tx, b.barcode);
      const sku = b.sku || (await nextNumber(tx, 'sku')).replace('SKU-', 'P');
      const created = await tx.product.create({
        data: {
          name: b.name,
          sku,
          barcode: b.barcode,
          categoryId: b.categoryId ?? null,
          unitId: b.unitId ?? null,
          purchasePrice: b.purchasePrice,
          avgCost: b.purchasePrice,
          sellingPrice: b.sellingPrice,
          wholesalePrice: b.wholesalePrice ?? null,
          minStock: b.minStock,
          warehouseMinPacks: b.warehouseMinPacks,
          expiryDate: b.expiryDate ? new Date(b.expiryDate) : null,
          isActive: b.isActive,
          notes: b.notes,
          imagePath: b.imagePath ?? null,
        },
      });
      if (b.openingQty && b.openingQty > 0) {
        // رصيد افتتاحي: حركة مخزون "opening" وليست مشتريات ولا تُخصم من الخزينة
        await stockIn(tx, {
          productId: created.id,
          qty: b.openingQty,
          unitCost: b.purchasePrice,
          type: 'OPENING',
          refType: 'product',
          refId: created.id,
          userId: req.user!.id,
          note: 'رصيد افتتاحي',
        });
      }
      await audit(tx, req.user!.id, 'CREATE', 'product', created.id, { name: b.name, sku, openingQty: b.openingQty ?? 0 });
      return created;
    });
    res.json({ id: p.id, sku: p.sku });
  }),
);

productsRouter.put(
  '/products/:id',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(productBody.omit({ openingQty: true }), req.body);
    const old = await prisma.product.findUnique({ where: { id } });
    if (!old) fail(404, 'المنتج غير موجود');
    checkImage(b.imagePath, old!.imagePath);
    if (b.barcode) {
      b.barcode = normalizeCode(b.barcode);
      await assertCodeFree(prisma, b.barcode, id);
    }
    const data: any = {
      name: b.name,
      barcode: b.barcode,
      categoryId: b.categoryId ?? null,
      unitId: b.unitId ?? null,
      purchasePrice: b.purchasePrice,
      sellingPrice: b.sellingPrice,
      ...(b.wholesalePrice !== undefined ? { wholesalePrice: b.wholesalePrice } : {}),
      minStock: b.minStock,
      warehouseMinPacks: b.warehouseMinPacks,
      expiryDate: b.expiryDate ? new Date(b.expiryDate) : null,
      isActive: b.isActive,
      notes: b.notes,
    };
    if (b.sku) data.sku = b.sku;
    if (b.imagePath !== undefined) data.imagePath = b.imagePath;
    // تعديل سعر الشراء لا يغيّر تكلفة الفواتير القديمة (محفوظة في cost_snapshot).
    // ولا يغيّر متوسط التكلفة لبضاعة موجودة؛ فقط إن كان الرصيد صفرًا نعتمده كتكلفة مبدئية.
    if (old!.stockQty <= EPS && b.purchasePrice !== old!.purchasePrice) data.avgCost = b.purchasePrice;
    await prisma.product.update({ where: { id }, data });
    const changes: any = {};
    for (const k of ['name', 'sellingPrice', 'purchasePrice', 'minStock', 'isActive', 'barcode', 'imagePath'] as const) {
      if ((data as any)[k] !== undefined && (old as any)[k] !== (data as any)[k]) changes[k] = { from: (old as any)[k], to: (data as any)[k] };
    }
    await audit(prisma, req.user!.id, 'UPDATE', 'product', id, changes);
    res.json({ ok: true });
  }),
);

productsRouter.get(
  '/products/:id/movements',
  requirePerm('inventory.view'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const showCost = can(req, 'products.view_cost');
    const names = await userNames();
    const rows = await prisma.stockMovement.findMany({ where: { productId: id }, orderBy: { id: 'desc' }, take: 500 });
    res.json(
      rows.map((m) => ({
        id: m.id,
        type: m.movementType,
        quantity: m.quantity,
        location: m.location,
        packSize: m.packSize,
        packs: m.packs,
        balanceAfter: m.balanceAfter,
        unitCost: showCost ? m.unitCost : undefined,
        avgCostAfter: showCost ? m.avgCostAfter : undefined,
        referenceType: m.referenceType,
        referenceId: m.referenceId,
        note: m.note,
        userName: m.userId ? names.get(m.userId) : null,
        createdAt: m.createdAt,
      })),
    );
  }),
);

productsRouter.post(
  '/products/:id/adjust',
  requirePerm('inventory.adjust'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(
      z.object({
        quantity: z.coerce.number().refine((n) => n !== 0, 'الكمية لا يمكن أن تكون صفرًا'),
        reason: zStr.min(3, 'اكتب سبب التسوية'),
        location: z.enum(['SHOP', 'WAREHOUSE']).default('SHOP'),
        packSize: z.coerce.number().positive().optional(), // للمخزن: quantity = عدد الكراتين
      }),
      req.body,
    );
    if (b.location === 'WAREHOUSE' && !b.packSize) fail(400, 'حدد حجم الكرتونة');
    const pieces = b.location === 'WAREHOUSE' ? Math.abs(b.quantity) * b.packSize! : Math.abs(b.quantity);
    await inTx(async (tx) => {
      const adj = await tx.stockAdjustment.create({ data: { productId: id, quantity: b.quantity > 0 ? pieces : -pieces, reason: b.reason, userId: req.user!.id } });
      const common = { productId: id, qty: pieces, type: 'ADJUSTMENT', refType: 'stock_adjustment', refId: adj.id, userId: req.user!.id, note: b.reason, location: b.location, packSize: b.packSize };
      if (b.quantity > 0) await stockIn(tx, { ...common, unitCost: null });
      else await stockOut(tx, { ...common, allowNegative: false });
      await audit(tx, req.user!.id, 'ADJUST_STOCK', 'product', id, b);
    });
    res.json({ ok: true });
  }),
);

// ───────── عبوات المنتج (كرتونة / بلاتة…) ─────────
const packageBody = z.object({
  id: zOptId,
  name: zStr.min(1, 'اكتب اسم العبوة (كرتونة، بلاتة…)').max(40),
  pieces: z.coerce.number().int('عدد القطع لازم يكون عدد صحيح').min(2, 'العبوة لازم فيها قطعتين على الأقل').max(100000),
  supplierId: zOptId,
  barcode: zOptStr,
  sellPrice: zMoney.nullable().optional(),
});

/** حفظ كل عبوات المنتج مرة واحدة: المحذوفة تتوقف (لا تُحذف، لأن فواتير قديمة قد تشير لها) */
productsRouter.put(
  '/products/:id/packages',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ packages: z.array(packageBody).max(20) }), req.body);
    const names = b.packages.map((k) => `${k.name}|${k.pieces}|${k.supplierId ?? ''}`);
    if (new Set(names).size !== names.length) fail(400, 'عبوة مكررة بنفس الاسم والحجم والمورد');
    const codes = b.packages.map((k) => (k.barcode ? normalizeCode(k.barcode) : null)).filter(Boolean);
    if (new Set(codes).size !== codes.length) fail(400, 'نفس الباركود مكرر لعبوتين');
    await inTx(async (tx) => {
      const p = await tx.product.findUnique({ where: { id }, include: { packages: true } });
      if (!p) return fail(404, 'المنتج غير موجود');
      const keep = new Set<number>();
      for (const k of b.packages) {
        const barcode = k.barcode ? normalizeCode(k.barcode) : null;
        if (barcode) {
          if (barcode === p.barcode) fail(400, `باركود «${k.name}» هو نفس باركود القطعة — باركود الكرتونة يكون مختلف`);
          await assertCodeFree(tx, barcode, undefined, k.id ?? undefined);
        }
        if (k.supplierId && !(await tx.supplier.findUnique({ where: { id: k.supplierId } }))) fail(404, 'المورد غير موجود');
        const data = { name: k.name, pieces: k.pieces, supplierId: k.supplierId ?? null, barcode, sellPrice: k.sellPrice ?? null, isActive: true };
        if (k.id) {
          if (!p.packages.some((x) => x.id === k.id)) fail(404, 'عبوة غير موجودة لهذا المنتج');
          await tx.productPackage.update({ where: { id: k.id }, data });
          keep.add(k.id);
        } else {
          keep.add((await tx.productPackage.create({ data: { ...data, productId: id } })).id);
        }
      }
      // باركود العبوة الموقوفة يتحرر عشان يتسجل في مكان تاني
      await tx.productPackage.updateMany({ where: { productId: id, id: { notIn: [...keep] } }, data: { isActive: false, barcode: null } });
      await audit(tx, req.user!.id, 'UPDATE_PACKAGES', 'product', id, { packages: b.packages.map((k) => ({ name: k.name, pieces: k.pieces, sellPrice: k.sellPrice ?? null })) });
    });
    const p = await prisma.product.findUniqueOrThrow({ where: { id }, include: productInclude });
    res.json(productJson(req, p));
  }),
);

// ───────── النقل بين المخزن والمحل ─────────
productsRouter.post(
  '/stock/transfer',
  requirePerm('inventory.transfer', 'inventory.adjust'),
  ah(async (req, res) => {
    const b = parse(
      z.object({
        productId: zId,
        packSize: z.coerce.number().int().min(1, 'حجم العبوة غير صحيح'), // 1 = قطع فكة في المخزن
        packs: z.coerce.number().int('النقل بعدد صحيح').positive('العدد لازم يكون أكبر من صفر').max(100000),
        to: z.enum(['SHOP', 'WAREHOUSE']).default('SHOP'),
        clientRef: z.string().max(80).optional(),
      }),
      req.body,
    );
    // منع تكرار النقل لو الموبايل أعاد الإرسال بعد انقطاع النت
    if (b.clientRef) {
      const dup = await prisma.auditLog.findFirst({ where: { action: 'TRANSFER', entityType: 'product', entityId: b.productId, details: { contains: `"clientRef":"${b.clientRef.replace(/"/g, '')}"` } } });
      if (dup) return res.json({ ok: true, duplicate: true });
    }
    const r = await inTx(async (tx) => {
      const p = await tx.product.findUnique({ where: { id: b.productId } });
      if (!p) return fail(404, 'المنتج غير موجود');
      const moved = await transferStock(tx, { productId: b.productId, packSize: b.packSize, packs: b.packs, to: b.to, userId: req.user!.id, note: b.to === 'SHOP' ? `نقل ${b.packs} كرتونة (${b.packSize}) للمحل` : `نقل ${b.packs} كرتونة (${b.packSize}) للمخزن` });
      await audit(tx, req.user!.id, 'TRANSFER', 'product', b.productId, { name: p.name, to: b.to, packSize: b.packSize, packs: b.packs, pieces: moved.qty, clientRef: b.clientRef });
      return moved;
    });
    const p = await prisma.product.findUniqueOrThrow({ where: { id: b.productId }, include: productInclude });
    res.json({ ok: true, pieces: r.qty, product: productJson(req, p) });
  }),
);

// ───────── فتح كرتونة جوه المخزن (تفضل في المخزن قطع فكة) ─────────
productsRouter.post(
  '/stock/open-pack',
  requirePerm('inventory.transfer', 'inventory.adjust'),
  ah(async (req, res) => {
    const b = parse(z.object({ productId: zId, packSize: z.coerce.number().int().min(2), packs: z.coerce.number().int().positive().max(10000), clientRef: z.string().max(80).optional() }), req.body);
    if (b.clientRef) {
      const dup = await prisma.auditLog.findFirst({ where: { action: 'OPEN_PACK', entityType: 'product', entityId: b.productId, details: { contains: `"clientRef":"${b.clientRef.replace(/"/g, '')}"` } } });
      if (dup) return res.json({ ok: true, duplicate: true });
    }
    await inTx(async (tx) => {
      const p = await tx.product.findUnique({ where: { id: b.productId } });
      if (!p) return fail(404, 'المنتج غير موجود');
      const qty = b.packs * b.packSize;
      const note = `فتح ${b.packs} كرتونة (${b.packSize}) في المخزن`;
      await stockOut(tx, { productId: b.productId, qty, type: 'TRANSFER_OUT', refType: 'open_pack', userId: req.user!.id, note, location: 'WAREHOUSE', packSize: b.packSize });
      await stockIn(tx, { productId: b.productId, qty, unitCost: null, type: 'TRANSFER_IN', refType: 'open_pack', userId: req.user!.id, note, location: 'WAREHOUSE', packSize: 1 });
      await audit(tx, req.user!.id, 'OPEN_PACK', 'product', b.productId, { name: p.name, packSize: b.packSize, packs: b.packs, pieces: qty, clientRef: b.clientRef });
    });
    const p = await prisma.product.findUniqueOrThrow({ where: { id: b.productId }, include: productInclude });
    res.json({ ok: true, product: productJson(req, p) });
  }),
);

// ───────── رصيد أول مدة: تكتب الموجود فعلًا في المحل والمخزن، والبرنامج يسجل الفرق ─────────
productsRouter.post(
  '/stock/initial',
  requirePerm('inventory.adjust'),
  ah(async (req, res) => {
    const b = parse(
      z.object({
        items: z
          .array(
            z.object({
              productId: zId,
              shopQty: z.coerce.number().min(0).max(1e7).optional(),
              warehouse: z.array(z.object({ packSize: z.coerce.number().int().min(1), packs: z.coerce.number().int().min(0).max(1e6) })).max(10).optional(),
            }),
          )
          .min(1)
          .max(3000),
      }),
      req.body,
    );
    const changed = await inTx(async (tx) => {
      let n = 0;
      for (const it of b.items) {
        const p = await tx.product.findUnique({ where: { id: it.productId }, include: { warehouseStock: true } });
        if (!p) return fail(404, 'منتج غير موجود');
        const base = { productId: p.id, type: 'COUNT', refType: 'initial_stock', userId: req.user!.id, note: 'رصيد أول مدة' };
        if (it.shopQty !== undefined) {
          const d = r3(it.shopQty - p.shopQty);
          if (d > EPS) await stockIn(tx, { ...base, qty: d, unitCost: null });
          if (d < -EPS) await stockOut(tx, { ...base, qty: -d, allowNegative: true });
          if (Math.abs(d) > EPS) n++;
        }
        for (const w of it.warehouse ?? []) {
          const cur = p.warehouseStock.find((x) => x.packSize === w.packSize)?.packs ?? 0;
          const d = w.packs - cur;
          if (d > 0) await stockIn(tx, { ...base, qty: d * w.packSize, unitCost: null, location: 'WAREHOUSE', packSize: w.packSize });
          if (d < 0) await stockOut(tx, { ...base, qty: -d * w.packSize, allowNegative: true, location: 'WAREHOUSE', packSize: w.packSize });
          if (d !== 0) n++;
        }
      }
      await audit(tx, req.user!.id, 'INITIAL_STOCK', 'system', null, { items: b.items.length, changed: n });
      return n;
    });
    res.json({ ok: true, changed });
  }),
);

// ───────── الجرد ─────────
// الحالات: DRAFT (جارٍ العدّ) → SUBMITTED (أنهى العامل العدّ وأرسله) → APPROVED (اعتمده صاحب الصلاحية) أو CANCELLED.
// قاعدة أساسية: المخزون لا يتغير إطلاقًا قبل الاعتماد.
// رصيد النظام يُثبَّت لحظة عدّ كل صنف (وليس لحظة بدء الجرد)، والاعتماد يطبّق الفرق فقط على الرصيد الحالي،
// فالمبيعات التي تحدث أثناء الجرد — قبل عدّ الصنف أو بعده — تبقى صحيحة.
const COUNT_PERMS = ['inventory.count', 'inventory.adjust'];
const COUNT_ST: Record<string, string> = { DRAFT: 'جارٍ', SUBMITTED: 'بانتظار الاعتماد', APPROVED: 'معتمد', CANCELLED: 'ملغى' };

function countItemJson(req: Request, it: any, names: Map<number, string>) {
  const showCost = can(req, 'products.view_cost');
  const p = it.product;
  const diff = it.actualQty == null ? null : r3(it.actualQty - it.systemQty);
  return {
    id: it.id,
    productId: it.productId,
    systemQty: it.systemQty,
    actualQty: it.actualQty,
    packSize: it.packSize ?? null,
    diff,
    countedAt: it.countedAt ?? null,
    countedByName: it.countedBy ? (names.get(it.countedBy) ?? null) : null,
    product: {
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      stockQty: p.stockQty,
      shopQty: p.shopQty,
      sellingPrice: p.sellingPrice,
      imagePath: p.imagePath ?? null,
      unitName: p.unit?.name ?? 'قطعة',
      categoryName: p.category?.name ?? null,
      categoryColor: p.category ? resolveColor(p.category) : null,
      ...(showCost ? { avgCost: p.avgCost } : {}),
    },
    ...(showCost && diff != null ? { diffValue: Math.round(diff * (it.packSize ?? 1) * p.avgCost * 100) / 100 } : {}),
  };
}

async function loadCount(req: Request, id: number) {
  const sc = await prisma.stockCount.findUnique({
    where: { id },
    include: { items: { include: { product: { include: { unit: true, category: true } } }, orderBy: { id: 'asc' } } },
  });
  if (!sc) return fail(404, 'الجرد غير موجود');
  const names = await userNames();
  const items = sc.items.map((it) => countItemJson(req, it, names));
  const counted = items.filter((i) => i.actualQty != null);
  const withDiff = counted.filter((i) => Math.abs(i.diff!) >= EPS);
  const showCost = can(req, 'products.view_cost');
  return {
    id: sc.id,
    countDate: sc.countDate,
    status: sc.status,
    statusName: COUNT_ST[sc.status] ?? sc.status,
    location: sc.location,
    notes: sc.notes,
    createdBy: sc.createdBy,
    createdByName: names.get(sc.createdBy) ?? null,
    submittedByName: sc.submittedBy ? (names.get(sc.submittedBy) ?? null) : null,
    submittedAt: sc.submittedAt,
    approvedByName: sc.approvedBy ? (names.get(sc.approvedBy) ?? null) : null,
    approvedAt: sc.approvedAt,
    summary: {
      items: items.length,
      counted: counted.length,
      withDiff: withDiff.length,
      plus: r3(withDiff.filter((i) => i.diff! > 0).reduce((a, i) => a + i.diff!, 0)),
      minus: r3(withDiff.filter((i) => i.diff! < 0).reduce((a, i) => a + i.diff!, 0)),
      ...(showCost ? { diffValue: Math.round(withDiff.reduce((a, i) => a + (i.diffValue ?? 0), 0) * 100) / 100 } : {}),
    },
    canEdit: sc.status === 'DRAFT' ? COUNT_PERMS.some((p) => can(req, p)) : sc.status === 'SUBMITTED' && can(req, 'inventory.adjust'),
    canApprove: (sc.status === 'DRAFT' || sc.status === 'SUBMITTED') && can(req, 'inventory.adjust'),
    canSubmit: sc.status === 'DRAFT' && counted.length > 0,
    items,
  };
}

function assertEditable(req: Request, status: string) {
  if (status === 'DRAFT') return;
  if (status === 'SUBMITTED') {
    if (!can(req, 'inventory.adjust')) fail(409, 'الجرد أُرسل للاعتماد ولا يمكن تعديله — اطلب من صاحب المحل إعادة فتحه', 'COUNT_LOCKED');
    return;
  }
  fail(409, status === 'APPROVED' ? 'الجرد معتمد ولا يمكن تعديله' : 'الجرد ملغى', 'COUNT_LOCKED');
}

productsRouter.get(
  '/stock-counts',
  requirePerm(...COUNT_PERMS),
  ah(async (_req, res) => {
    const names = await userNames();
    const rows = await prisma.stockCount.findMany({ orderBy: { id: 'desc' }, take: 200, include: { items: { select: { actualQty: true } } } });
    res.json(
      rows.map(({ items, ...r }) => ({
        ...r,
        statusName: COUNT_ST[r.status] ?? r.status,
        itemsCount: items.length,
        countedCount: items.filter((i) => i.actualQty != null).length,
        createdByName: names.get(r.createdBy),
        submittedByName: r.submittedBy ? names.get(r.submittedBy) : null,
        approvedByName: r.approvedBy ? names.get(r.approvedBy) : null,
      })),
    );
  }),
);

productsRouter.get(
  '/stock-counts/:id',
  requirePerm(...COUNT_PERMS),
  ah(async (req, res) => {
    res.json(await loadCount(req, parse(zId, req.params.id)));
  }),
);

productsRouter.post(
  '/stock-counts',
  requirePerm(...COUNT_PERMS),
  ah(async (req, res) => {
    const b = parse(z.object({ categoryId: zOptId, notes: zOptStr, mode: z.enum(['all', 'scan']).default('all'), location: z.enum(['SHOP', 'WAREHOUSE']).default('SHOP') }), req.body);
    let items: { productId: number; systemQty: number; packSize: number | null }[] = [];
    if (b.mode === 'all') {
      const products = await prisma.product.findMany({
        where: { isActive: true, ...(b.categoryId ? { categoryId: b.categoryId } : {}) },
        orderBy: { name: 'asc' },
        select: { id: true, shopQty: true, packages: { where: { isActive: true }, select: { pieces: true } }, warehouseStock: true },
      });
      if (b.location === 'SHOP') items = products.map((p) => ({ productId: p.id, systemQty: p.shopQty, packSize: null }));
      else
        for (const p of products) {
          // كل أحجام الكراتين: المسجلة كعبوات + الموجودة فعلًا في المخزن
          const sizes = new Set([...p.packages.map((k) => k.pieces), ...p.warehouseStock.filter((w) => Math.abs(w.packs) > 1e-6).map((w) => w.packSize)]);
          for (const size of [...sizes].sort((a, z2) => a - z2)) items.push({ productId: p.id, systemQty: p.warehouseStock.find((w) => w.packSize === size)?.packs ?? 0, packSize: size });
        }
      if (!items.length) fail(400, b.location === 'WAREHOUSE' ? 'لا توجد منتجات لها كراتين مسجلة للجرد' : 'لا توجد منتجات للجرد');
    }
    const sc = await prisma.stockCount.create({
      data: {
        notes: b.notes ?? (b.mode === 'scan' ? 'جرد بالمسح من الموبايل' : null),
        createdBy: req.user!.id,
        location: b.location,
        items: { create: items },
      },
    });
    await audit(prisma, req.user!.id, 'CREATE', 'stock_count', sc.id, { mode: b.mode, location: b.location, categoryId: b.categoryId ?? null, items: items.length });
    res.json({ id: sc.id });
  }),
);

/** مسح باركود داخل الجرد: يجد المنتج ويضيفه للجرد إن لم يكن فيه، ويرجع بنده (رصيد النظام وما عُدّ حتى الآن) */
productsRouter.post(
  '/stock-counts/:id/scan',
  requirePerm(...COUNT_PERMS),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const body = parse(z.object({ code: zStr.min(1).max(64), packSize: z.coerce.number().positive().optional() }), req.body);
    const code = normalizeCode(body.code);
    const sc = await prisma.stockCount.findUnique({ where: { id } });
    if (!sc) return fail(404, 'الجرد غير موجود');
    assertEditable(req, sc.status);
    const hit = await findProductByCode(prisma, code);
    if (!hit) return res.json({ found: false, code, checkDigitOk: validCheckDigit(code) });
    let packSize: number | null = null;
    if (sc.location === 'WAREHOUSE') {
      // حجم الكرتونة: من باركود الكرتونة، أو اختيار المستخدم، أو الحجم الوحيد للمنتج
      const sizes = [...new Set([...hit.product.packages.map((k) => k.pieces), ...hit.product.warehouseStock.filter((w) => Math.abs(w.packs) > 1e-6).map((w) => w.packSize)])].sort((a, z2) => a - z2);
      packSize = hit.package?.pieces ?? body.packSize ?? (sizes.length === 1 ? sizes[0] : null);
      if (!packSize) {
        if (!sizes.length) return fail(409, `«${hit.product.name}» ليس له كرتونة مسجلة — أضف العبوة من شاشة المنتج أولًا`, 'NO_PACKAGE');
        return res.json({ found: true, code, needPackSize: true, productName: hit.product.name, options: hit.product.packages.map((k) => ({ name: k.name, pieces: k.pieces })).concat(sizes.filter((z2) => !hit.product.packages.some((k) => k.pieces === z2)).map((z2) => ({ name: 'كرتونة', pieces: z2 }))) });
      }
    }
    let item = await prisma.stockCountItem.findFirst({ where: { stockCountId: id, productId: hit.product.id, packSize } });
    let added = false;
    if (!item) {
      const systemQty = packSize ? (hit.product.warehouseStock.find((w) => w.packSize === packSize)?.packs ?? 0) : hit.product.shopQty;
      item = await prisma.stockCountItem.create({ data: { stockCountId: id, productId: hit.product.id, systemQty, packSize } });
      added = true;
    }
    const full = await prisma.stockCountItem.findUniqueOrThrow({ where: { id: item.id }, include: { product: { include: { unit: true, category: true } } } });
    res.json({ found: true, code, added, inactive: !hit.product.isActive, item: countItemJson(req, full, await userNames()) });
  }),
);

/**
 * تسجيل الكميات الفعلية. آمن لإعادة الإرسال: القيمة تُرسل كاملة (ليست زيادة)،
 * ومع prev (القيمة التي رآها الجهاز) يُرفض التعديل إن غيّرها جهاز آخر في نفس اللحظة.
 */
productsRouter.put(
  '/stock-counts/:id/items',
  requirePerm(...COUNT_PERMS),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const b = parse(
      z.object({
        items: z
          .array(z.object({ id: zId, actualQty: z.coerce.number().min(0, 'الكمية لا تكون سالبة').max(1e7).nullable(), prev: z.number().nullable().optional() }))
          .min(1)
          .max(5000),
      }),
      req.body,
    );
    const sc = await prisma.stockCount.findUnique({ where: { id } });
    if (!sc) return fail(404, 'الجرد غير موجود');
    assertEditable(req, sc.status);
    const now = new Date();
    const conflicts: { id: number; actualQty: number | null }[] = [];
    await inTx(async (tx) => {
      for (const i of b.items) {
        const it = await tx.stockCountItem.findFirst({ where: { id: i.id, stockCountId: id }, include: { product: { select: { shopQty: true, warehouseStock: true } } } });
        if (!it) return fail(404, 'صنف غير موجود في هذا الجرد');
        const cur = it.actualQty;
        const next = i.actualQty == null ? null : r3(i.actualQty);
        if (cur === next) continue; // إعادة إرسال لنفس القيمة: لا شيء
        if (i.prev !== undefined && i.prev !== cur) {
          conflicts.push({ id: i.id, actualQty: cur });
          continue;
        }
        const data: any = { actualQty: next, countedBy: req.user!.id, countedAt: now };
        // أول عدّ للصنف: نثبّت رصيد النظام الآن
        if (cur == null && next != null) data.systemQty = it.packSize ? (it.product.warehouseStock.find((w) => w.packSize === it.packSize)?.packs ?? 0) : it.product.shopQty;
        if (it.packSize && next != null && Math.abs(next - Math.round(next)) > 1e-6) fail(400, 'جرد المخزن بالكرتونة الكاملة');
        if (next == null) Object.assign(data, { countedBy: null, countedAt: null });
        await tx.stockCountItem.update({ where: { id: i.id }, data });
      }
    });
    if (conflicts.length) return res.status(409).json({ error: 'جهاز آخر عدّ نفس الصنف في نفس اللحظة — تم تحديث الكمية، راجعها', code: 'COUNT_CONFLICT', data: conflicts });
    res.json({ ok: true });
  }),
);

/** إنهاء العدّ وإرساله لصاحب الصلاحية للاعتماد */
productsRouter.post(
  '/stock-counts/:id/submit',
  requirePerm(...COUNT_PERMS),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const sc = await prisma.stockCount.findUnique({ where: { id }, include: { items: { select: { actualQty: true } } } });
    if (!sc) return fail(404, 'الجرد غير موجود');
    if (sc.status === 'SUBMITTED') return res.json({ ok: true, already: true });
    if (sc.status !== 'DRAFT') return fail(409, 'لا يمكن إرسال هذا الجرد', 'COUNT_LOCKED');
    const counted = sc.items.filter((i) => i.actualQty != null).length;
    if (!counted) fail(400, 'لم يتم عدّ أي صنف بعد');
    await prisma.stockCount.update({ where: { id }, data: { status: 'SUBMITTED', submittedBy: req.user!.id, submittedAt: new Date() } });
    await prisma.notification.create({
      data: { type: 'APPROVAL', title: 'جرد بانتظار الاعتماد', message: `${req.user!.name} أنهى الجرد رقم ${id} (${counted} صنف) — راجع الفروق واعتمده`, audience: 'owner', entityType: 'stock_count', entityId: id },
    });
    await audit(prisma, req.user!.id, 'SUBMIT', 'stock_count', id, { counted });
    res.json({ ok: true });
  }),
);

/** إعادة فتح جرد مُرسَل ليكمل العامل العدّ */
productsRouter.post(
  '/stock-counts/:id/reopen',
  requirePerm('inventory.adjust'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const sc = await prisma.stockCount.findUnique({ where: { id } });
    if (!sc) return fail(404, 'الجرد غير موجود');
    if (sc.status !== 'SUBMITTED') fail(409, 'الجرد ليس بانتظار الاعتماد', 'COUNT_LOCKED');
    await prisma.stockCount.update({ where: { id }, data: { status: 'DRAFT' } });
    await audit(prisma, req.user!.id, 'REOPEN', 'stock_count', id);
    res.json({ ok: true });
  }),
);

productsRouter.post(
  '/stock-counts/:id/approve',
  requirePerm('inventory.adjust'),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const result = await inTx(async (tx) => {
      const sc = await tx.stockCount.findUniqueOrThrow({ where: { id }, include: { items: { include: { product: { select: { name: true } } } } } });
      if (sc.status === 'APPROVED') fail(409, 'الجرد معتمد بالفعل', 'COUNT_LOCKED');
      if (sc.status !== 'DRAFT' && sc.status !== 'SUBMITTED') fail(409, 'لا يمكن اعتماد جرد ملغى', 'COUNT_LOCKED');
      // نغيّر الحالة أولًا بشرط الحالة القديمة: لو ضغط اثنان «اعتماد» معًا ينجح واحد فقط ولا تتكرر التسوية
      const moved = await tx.stockCount.updateMany({ where: { id, status: sc.status }, data: { status: 'APPROVED', approvedBy: req.user!.id, approvedAt: new Date() } });
      if (moved.count !== 1) fail(409, 'الجرد معتمد بالفعل', 'COUNT_LOCKED');
      const lines: { product: string; system: number; actual: number; diff: number; after: number }[] = [];
      for (const it of sc.items) {
        if (it.actualQty == null) continue;
        // الفرق مقابل رصيد النظام لحظة عدّ الصنف، ويُطبّق على الرصيد الحالي (يراعي المبيعات أثناء الجرد)
        const diff = r3(it.actualQty - it.systemQty);
        if (Math.abs(diff) < EPS) continue;
        // المخزن: الفرق بالكراتين ← قطع = الفرق × الحجم
        const wh = it.packSize ? { location: 'WAREHOUSE' as const, packSize: it.packSize } : { location: 'SHOP' as const };
        const common = { productId: it.productId, qty: r3(Math.abs(diff) * (it.packSize ?? 1)), type: 'COUNT', refType: 'stock_count', refId: sc.id, userId: req.user!.id, note: `جرد رقم ${sc.id}`, ...wh };
        const r = diff > 0 ? await stockIn(tx, { ...common, unitCost: null }) : await stockOut(tx, { ...common, allowNegative: true });
        lines.push({ product: it.product.name, system: it.systemQty, actual: it.actualQty, diff, after: (r as any)?.balanceAfter });
      }
      await audit(tx, req.user!.id, 'APPROVE', 'stock_count', id, { adjusted: lines.length, counted: sc.items.filter((i) => i.actualQty != null).length, lines: lines.slice(0, 200) });
      return { adjusted: lines.length };
    });
    res.json(result);
  }),
);

productsRouter.post(
  '/stock-counts/:id/cancel',
  requirePerm(...COUNT_PERMS),
  ah(async (req, res) => {
    const id = parse(zId, req.params.id);
    const sc = await prisma.stockCount.findUnique({ where: { id } });
    if (!sc) return fail(404, 'الجرد غير موجود');
    if (sc.status !== 'DRAFT' && sc.status !== 'SUBMITTED') fail(409, 'لا يمكن إلغاء جرد معتمد أو ملغى', 'COUNT_LOCKED');
    // العامل يلغي جرده هو فقط وهو جارٍ؛ صاحب صلاحية الاعتماد يلغي أي جرد
    if (!can(req, 'inventory.adjust') && (sc.createdBy !== req.user!.id || sc.status !== 'DRAFT')) fail(403, 'إلغاء هذا الجرد يحتاج صلاحية اعتماد الجرد', 'FORBIDDEN');
    await prisma.stockCount.update({ where: { id }, data: { status: 'CANCELLED' } });
    await audit(prisma, req.user!.id, 'CANCEL', 'stock_count', id);
    res.json({ ok: true });
  }),
);
