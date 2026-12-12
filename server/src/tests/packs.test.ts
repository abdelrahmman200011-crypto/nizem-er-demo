// اختبار المرحلة 6أ: المحل والمخزن، الكرتونة والقطعة، النقل، بيع الكرتونة، المرتجع لنفس المكان، جرد المخزن،
// النواقص المنفصلة — ثم مئات العمليات العشوائية للتأكد أن الإجمالي = المحل + المخزن دائمًا.
//   npm run test:packs
import path from 'node:path';
import fs from 'node:fs';

const DB = path.resolve('prisma/data/test-packs.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-packs/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-packs/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-packs.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-packs'), { recursive: true, force: true });

const { prisma } = await import('../lib/core.js');
const { initSchemaIfNeeded, seedBase } = await import('../lib/bootstrap.js');
const { runMigrations } = await import('../lib/migrations.js');
const { createApp } = await import('../app.js');

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed++;
    console.log(`  ✔ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✘ ${name}`, detail !== undefined ? JSON.stringify(detail) : '');
  }
}
const near = (a: number, b: number, e = 0.011) => Math.abs(a - b) < e;

let server: any;
try {
  console.log('\n■ ترقية قاعدة قديمة: الرصيد الحالي في المحل');
  await initSchemaIfNeeded(fs.readFileSync(path.resolve('src/tests/fixtures/schema-v1.0.sql'), 'utf8'));
  await prisma.$executeRawUnsafe(`INSERT INTO "products" ("id","name","sku","purchasePrice","avgCost","sellingPrice","stockQty","minStock","isActive","createdAt","updatedAt") VALUES (1,'منتج قديم','P0001',5,5,9,7,0,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`);
  const applied = await runMigrations(() => undefined);
  check('تطبيق الترقية 005', applied.includes('005_shop_warehouse_packages'), applied);
  const old = await prisma.product.findUniqueOrThrow({ where: { id: 1 } });
  check('الرصيد القديم (7) أصبح رصيد المحل', old.shopQty === 7 && old.stockQty === 7);
  check('المخزن يبدأ فارغًا', (await prisma.warehouseStock.count()) === 0);
  check('إعادة تشغيل الترقية لا تكرر النقل', (await runMigrations(() => undefined)).length === 0 && (await prisma.product.findUniqueOrThrow({ where: { id: 1 } })).shopQty === 7);
  await seedBase();

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  function client() {
    let cookie = '';
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const text = await r.text();
      let data: any = {};
      try {
        data = JSON.parse(text);
      } catch {
        /* */
      }
      return { status: r.status, data };
    };
    return { get: (u: string) => call('GET', u), post: (u: string, b?: unknown) => call('POST', u, b ?? {}), put: (u: string, b: unknown) => call('PUT', u, b) };
  }
  const owner = client();
  const emp = client();
  await owner.post('/setup', { shopName: 'اختبار الكرتونة', ownerName: 'المالك', ownerUsername: 'owner1', ownerPassword: 'owner-pass', employeeName: 'العامل', employeeUsername: 'emp1', employeePassword: 'emp-pass1' });
  await prisma.user.updateMany({ data: { mustChangePassword: false } });
  await owner.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  await emp.post('/auth/login', { username: 'emp1', password: 'emp-pass1' });
  const cashPM = ((await owner.get('/payment-methods')).data as any[]).find((p) => p.code === 'cash').id;
  const sup = (await owner.post('/suppliers', { name: 'مورد النور' })).data.id;

  const P = (await owner.post('/products', { name: 'مناديل 500', barcode: '6221000000017', purchasePrice: 4, sellingPrice: 6, minStock: 10, openingQty: 30 })).data.id;
  const Q = (await owner.post('/products', { name: 'مسحوق 3 كجم', purchasePrice: 90, sellingPrice: 120, openingQty: 4 })).data.id;
  const prod = async (id: number) => (await owner.get(`/products/${id}`)).data;
  const raw = async (id: number) => prisma.product.findUniqueOrThrow({ where: { id }, include: { warehouseStock: true } });
  const wh = async (id: number, size: number) => (await prisma.warehouseStock.findUnique({ where: { productId_packSize: { productId: id, packSize: size } } }))?.packs ?? 0;

  console.log('\n■ العبوات');
  check('العامل ممنوع من تعديل العبوات', (await emp.put(`/products/${P}/packages`, { packages: [] })).status === 403);
  const pk = await owner.put(`/products/${P}/packages`, { packages: [{ name: 'كرتونة', pieces: 24, barcode: '6221000000024' }, { name: 'كرتونة', pieces: 12, supplierId: sup, sellPrice: 65 }] });
  check('حفظ عبوتين (24 قطعة، و12 قطعة بسعر خاص لمورد معين)', pk.status === 200 && pk.data.packages.length === 2, pk.data);
  const c24 = pk.data.packages.find((k: any) => k.pieces === 24);
  const c12 = pk.data.packages.find((k: any) => k.pieces === 12);
  check('سعر الكرتونة التلقائي = 24 × 6 = 144', c24.price === 144 && c24.sellPrice === null);
  check('السعر الخاص للكرتونة 12 = 65', c12.price === 65 && c12.supplierId === sup);
  check('باركود الكرتونة = باركود القطعة مرفوض', (await owner.put(`/products/${P}/packages`, { packages: [{ name: 'كرتونة', pieces: 24, barcode: '6221000000017' }] })).status === 400);
  check('باركود مستخدم لمنتج آخر مرفوض', (await owner.put(`/products/${Q}/packages`, { packages: [{ name: 'كرتونة', pieces: 6, barcode: '6221000000024' }] })).status === 409);
  check('عبوة بقطعة واحدة أو كسر مرفوضة', (await owner.put(`/products/${Q}/packages`, { packages: [{ name: 'كرتونة', pieces: 1 }] })).status === 400 && (await owner.put(`/products/${Q}/packages`, { packages: [{ name: 'كرتونة', pieces: 2.5 }] })).status === 400);
  check('منتج جديد بباركود كرتونة موجودة مرفوض', (await owner.post('/products', { name: 'مكرر', barcode: '6221000000024', sellingPrice: 5 })).status === 409);
  await owner.put(`/products/${Q}/packages`, { packages: [{ name: 'كرتونة', pieces: 6 }, { name: 'كرتونة', pieces: 4 }] });
  const lk = await emp.get('/products/lookup?code=6221000000024');
  check('الكاشير يمسح باركود الكرتونة → المنتج + الكرتونة', lk.status === 200 && lk.data.id === P && lk.data.scannedPackage?.pieces === 24, lk.data);
  const sc = await emp.get('/products/scan?code=6221000000024');
  check('ماسح الموبايل يعرف إنها كرتونة', sc.data.found && sc.data.package?.pieces === 24);

  console.log('\n■ المخزن والنقل');
  const adj = await owner.post(`/products/${P}/adjust`, { quantity: 5, reason: 'رصيد افتتاحي للمخزن', location: 'WAREHOUSE', packSize: 24 });
  check('إدخال 5 كراتين للمخزن', adj.status === 200 && (await wh(P, 24)) === 5);
  let r = await raw(P);
  check('الإجمالي = 30 محل + 120 مخزن = 150', r.shopQty === 30 && r.stockQty === 150);
  let pj = await prod(P);
  check('المنتج يعرض المحل والمخزن', pj.shopQty === 30 && pj.warehousePacks === 5 && pj.warehouseQty === 120 && pj.warehouse[0].packSize === 24);
  // صلاحية النقل للعامل بقت افتراضية (طريقة شغل المحل) — نتأكد إنها بتتسحب صح
  const trPerm = await prisma.permission.findUniqueOrThrow({ where: { key: 'inventory.transfer' } });
  const empR = await prisma.role.findUniqueOrThrow({ where: { name: 'employee' } });
  await prisma.rolePermission.deleteMany({ where: { roleId: empR.id, permissionId: trPerm.id } });
  check('لو المالك سحب صلاحية النقل من العامل: ممنوع', (await emp.post('/stock/transfer', { productId: P, packSize: 24, packs: 1 })).status === 403);
  const t1 = await owner.post('/stock/transfer', { productId: P, packSize: 24, packs: 2, clientRef: 'tr-1' });
  check('نقل 2 كرتونة للمحل = 48 قطعة', t1.status === 200 && t1.data.pieces === 48, t1.data);
  r = await raw(P);
  check('المحل 78، المخزن 3، والإجمالي لم يتغير 150', r.shopQty === 78 && (await wh(P, 24)) === 3 && r.stockQty === 150);
  check('إعادة إرسال نفس النقل لا تكرره', (await owner.post('/stock/transfer', { productId: P, packSize: 24, packs: 2, clientRef: 'tr-1' })).data.duplicate === true && (await wh(P, 24)) === 3);
  const tooMuch = await owner.post('/stock/transfer', { productId: P, packSize: 24, packs: 9 });
  check('نقل أكثر من الموجود مرفوض', tooMuch.status === 409 && tooMuch.data.code === 'INSUFFICIENT_STOCK');
  check('نقل حجم غير موجود في المخزن مرفوض', (await owner.post('/stock/transfer', { productId: P, packSize: 12, packs: 1 })).status === 409);
  check('نقل نص كرتونة مرفوض', (await owner.post('/stock/transfer', { productId: P, packSize: 24, packs: 1.5 })).status === 400);
  const back = await owner.post('/stock/transfer', { productId: P, packSize: 24, packs: 1, to: 'WAREHOUSE' });
  check('نقل كرتونة من المحل للمخزن', back.status === 200 && (await raw(P)).shopQty === 54 && (await wh(P, 24)) === 4);
  const avgBefore = (await raw(P)).avgCost;
  check('النقل لا يغيّر متوسط التكلفة', avgBefore === 4);
  const mv = await prisma.stockMovement.findMany({ where: { productId: P, movementType: { in: ['TRANSFER_IN', 'TRANSFER_OUT'] } } });
  check('حركات النقل مسجلة بالمكان والكراتين', mv.length === 4 && mv.some((m) => m.location === 'WAREHOUSE' && m.packs === -2 && m.quantity === -48));

  console.log('\n■ بيع الكرتونة');
  const s1 = await emp.post('/sales', { items: [{ productId: P, quantity: 1, packageId: c24.id }], payments: [{ paymentMethodId: cashPM, amount: 144 }] });
  check('بيع كرتونة من المحل بالسعر التلقائي 144', s1.status === 200, s1.data);
  check('خصم 24 قطعة من المحل', (await raw(P)).shopQty === 30);
  const d1 = (await owner.get(`/sales/${s1.data.id}`)).data;
  const it1 = d1.items[0];
  check('بند الفاتورة: 24 قطعة، كرتونة واحدة، المحل', it1.quantity === 24 && it1.packs === 1 && it1.packSize === 24 && it1.packName === 'كرتونة' && it1.location === 'SHOP' && near(it1.lineTotal, 144), it1);
  check('تكلفة البيع = 24 × 4 = 96', near(it1.costSnapshot * it1.quantity, 96));
  check('العامل لا يغيّر سعر الكرتونة', (await emp.post('/sales', { items: [{ productId: P, quantity: 1, packageId: c24.id, unitPrice: 100 }], payments: [{ paymentMethodId: cashPM, amount: 100 }] })).status === 403);
  const s2 = await emp.post('/sales', { items: [{ productId: P, quantity: 2, packageId: c24.id, location: 'WAREHOUSE' }], payments: [{ paymentMethodId: cashPM, amount: 288 }] });
  check('بيع 2 كرتونة من المخزن مباشرة', s2.status === 200 && (await wh(P, 24)) === 2 && (await raw(P)).shopQty === 30, s2.data);
  const s3 = await emp.post('/sales', { items: [{ productId: P, quantity: 1, packageId: c12.id, location: 'WAREHOUSE' }], payments: [{ paymentMethodId: cashPM, amount: 65 }] });
  check('بيع كرتونة غير موجودة في المخزن مرفوض (حتى مع السماح بالسالب)', s3.status === 409);
  check('بيع قطع فكة من المخزن مرفوض', (await emp.post('/sales', { items: [{ productId: P, quantity: 3, location: 'WAREHOUSE' }], payments: [{ paymentMethodId: cashPM, amount: 18 }] })).status === 400);
  check('نص كرتونة مرفوض', (await emp.post('/sales', { items: [{ productId: P, quantity: 0.5, packageId: c24.id }], payments: [{ paymentMethodId: cashPM, amount: 72 }] })).status === 400);
  const s4 = await owner.post('/sales', { items: [{ productId: P, quantity: 1, packageId: c12.id }, { productId: P, quantity: 2 }], payments: [{ paymentMethodId: cashPM, amount: 77 }] });
  check('فاتورة فيها كرتونة بسعر خاص 65 + قطعتين = 77', s4.status === 200 && (await raw(P)).shopQty === 16, s4.data);
  const sum = (await owner.get('/reports/summary')).data;
  check('الربح صح: المبيعات 509 − التكلفة (24+48+12+2)×4 = 344 → 165', near(sum.netSales, 509) && near(sum.cogs, 344) && near(sum.grossProfit, 165), sum);

  console.log('\n■ المرتجع والإلغاء لنفس المكان');
  const d2 = (await owner.get(`/sales/${s2.data.id}`)).data;
  const rt = await owner.post(`/sales/${s2.data.id}/returns`, { items: [{ saleItemId: d2.items[0].id, quantity: 24 }], reason: 'رجّع كرتونة', refundMethod: 'CASH' });
  check('مرتجع كرتونة كاملة بيعت من المخزن يرجع للمخزن', rt.status === 200 && (await wh(P, 24)) === 3 && (await raw(P)).shopQty === 16, rt.data);
  await owner.post(`/sales/${s2.data.id}/returns`, { items: [{ saleItemId: d2.items[0].id, quantity: 5 }], reason: 'رجّع قطع', refundMethod: 'CASH' });
  check('مرتجع قطع من كرتونة المخزن يرجع للمحل', (await wh(P, 24)) === 3 && (await raw(P)).shopQty === 21);
  check('قيمة المرتجع بسعر القطعة الصحيح (5 × 6 = 30)', near((await prisma.salesReturn.findFirst({ orderBy: { id: 'desc' } }))!.totalRefund, 30));
  const s5 = await owner.post('/sales', { items: [{ productId: P, quantity: 1, packageId: c24.id, location: 'WAREHOUSE' }], payments: [{ paymentMethodId: cashPM, amount: 144 }] });
  const wBefore = await wh(P, 24);
  await owner.post(`/sales/${s5.data.id}/cancel`, { reason: 'خطأ' });
  check('إلغاء فاتورة كرتونة من المخزن يرجعها للمخزن', (await wh(P, 24)) === wBefore + 1);

  console.log('\n■ النواقص المنفصلة');
  await prisma.notification.deleteMany({});
  await owner.post(`/products/${P}/adjust`, { quantity: -15, reason: 'تالف' });
  let n = await prisma.notification.findFirst({ where: { type: 'LOW_STOCK', entityId: P, isRead: false } });
  check('المحل تحت الحد والمخزن فيه → «انقل من المخزن»', !!n && n.title.includes('انقل من المخزن'), n);
  await owner.post('/stock/transfer', { productId: P, packSize: 24, packs: 1 });
  check('النقل يغلق تنبيه المحل', !(await prisma.notification.findFirst({ where: { type: 'LOW_STOCK', entityId: P, isRead: false } })));
  const qr = await raw(Q);
  await owner.put(`/products/${Q}`, { name: qr.name, purchasePrice: 90, sellingPrice: 120, minStock: 2, warehouseMinPacks: 1, isActive: true });
  await owner.post(`/products/${Q}/adjust`, { quantity: 1, reason: 'مخزن', location: 'WAREHOUSE', packSize: 6 });
  await emp.post('/sales', { items: [{ productId: Q, quantity: 3 }], payments: [{ paymentMethodId: cashPM, amount: 360 }] });
  n = await prisma.notification.findFirst({ where: { type: 'LOW_STOCK', entityId: Q, isRead: false } });
  check('منتج تاني: المحل ناقص والمخزن فيه كرتونة → «انقل»', !!n && n.title.includes('انقل'));
  await emp.post('/sales', { items: [{ productId: Q, quantity: 1, packageId: (await prod(Q)).packages.find((k: any) => k.pieces === 6).id, location: 'WAREHOUSE' }], payments: [{ paymentMethodId: cashPM, amount: 720 }] });
  const nw = await prisma.notification.findFirst({ where: { type: 'LOW_WAREHOUSE', entityId: Q, isRead: false } });
  check('المخزن وصل لحده الأدنى → «المخزن ناقص»', !!nw && nw.title === 'المخزن ناقص');
  await prisma.notification.deleteMany({ where: { entityId: Q } });
  await emp.post('/sales', { items: [{ productId: Q, quantity: 1 }], payments: [{ paymentMethodId: cashPM, amount: 120 }] });
  n = await prisma.notification.findFirst({ where: { type: 'LOW_STOCK', entityId: Q, isRead: false } });
  check('المحل والمخزن فاضيين → «اطلب من المندوب»', !!n && !n.title.includes('انقل') && n.message.includes('اطلب من المندوب'), n);
  const ov = (await owner.get('/mobile/overview')).data;
  check('لوحة الموبايل: النواقص بالمحل ومعاها كراتين المخزن', ov.lowStock.rows.some((x: any) => x.id === Q && x.stockQty === 0 && x.warehousePacks === 0));

  console.log('\n■ جرد المخزن بالكراتين');
  await owner.post(`/products/${Q}/adjust`, { quantity: 3, reason: 'مخزن', location: 'WAREHOUSE', packSize: 6 });
  await owner.post(`/products/${Q}/adjust`, { quantity: 2, reason: 'مخزن', location: 'WAREHOUSE', packSize: 4 });
  const wc = (await owner.post('/stock-counts', { mode: 'scan', location: 'WAREHOUSE' })).data.id;
  const qBar = '6221000000031';
  await owner.put(`/products/${Q}`, { name: qr.name, barcode: qBar, purchasePrice: 90, sellingPrice: 120, minStock: 2, warehouseMinPacks: 1, isActive: true });
  const need = await owner.post(`/stock-counts/${wc}/scan`, { code: qBar });
  check('منتج له حجمين → يسأل عن حجم الكرتونة', need.data.needPackSize === true && need.data.options.length === 2, need.data);
  const it6 = (await owner.post(`/stock-counts/${wc}/scan`, { code: qBar, packSize: 6 })).data.item;
  check('بند الجرد بالكراتين: النظام 3 كراتين حجم 6', it6.packSize === 6 && it6.systemQty === 3, it6);
  const itP = (await owner.post(`/stock-counts/${wc}/scan`, { code: '6221000000024' })).data.item;
  check('باركود الكرتونة يحدد الحجم لوحده', itP.packSize === 24 && itP.productId === P);
  check('عدّ نص كرتونة مرفوض', (await owner.put(`/stock-counts/${wc}/items`, { items: [{ id: it6.id, actualQty: 2.5, prev: null }] })).status === 400);
  await owner.put(`/stock-counts/${wc}/items`, { items: [{ id: it6.id, actualQty: 2, prev: null }] });
  const wcD = (await owner.get(`/stock-counts/${wc}`)).data;
  check('قيمة الفرق: −1 كرتونة × 6 × 90 = −540', wcD.location === 'WAREHOUSE' && near(wcD.summary.diffValue, -540), wcD.summary);
  const qBefore = await raw(Q);
  await owner.post(`/stock-counts/${wc}/approve`);
  const qAfter = await raw(Q);
  check('الاعتماد: المخزن 2 كرتونة (6)، والمحل لم يتغير، والإجمالي −6', (await wh(Q, 6)) === 2 && qAfter.shopQty === qBefore.shopQty && near(qAfter.stockQty, qBefore.stockQty - 6));
  const sc2 = (await owner.post('/stock-counts', { mode: 'all', location: 'WAREHOUSE' })).data.id;
  const all = (await owner.get(`/stock-counts/${sc2}`)).data;
  check('جرد المخزن الكامل: بند لكل حجم كرتونة', all.items.filter((i: any) => i.productId === Q).length === 2 && all.items.filter((i: any) => i.productId === P).length === 2, all.items.map((i: any) => [i.productId, i.packSize]));
  const shopCount = (await owner.post('/stock-counts', { mode: 'all', location: 'SHOP' })).data.id;
  const sd = (await owner.get(`/stock-counts/${shopCount}`)).data;
  check('جرد المحل: رصيد النظام = المحل فقط (مش الإجمالي)', sd.items.find((i: any) => i.productId === P).systemQty === (await raw(P)).shopQty);

  console.log('\n■ شاشات الموبايل (6ب)');
  const empId = (await prisma.user.findFirstOrThrow({ where: { username: 'emp1' } })).id;
  const ownerId = (await prisma.user.findFirstOrThrow({ where: { username: 'owner1' } })).id;
  const oSales = (await owner.get(`/sales?userId=${empId}`)).data as any[];
  check('المالك يفلتر الفواتير بالكاشير', oSales.length > 0 && oSales.every((x) => x.userId === empId), oSales.map((x) => x.userId));
  check('كل فاتورة معاها عدد الأصناف', oSales.every((x) => typeof x.itemsCount === 'number' && x.itemsCount >= 1));
  check('المالك يشوف الربح في القائمة', oSales.every((x) => x.profit !== undefined));
  const eSales = (await emp.get(`/sales?userId=${ownerId}`)).data as any[];
  check('العامل يشوف فواتيره هو بس حتى لو طلب فواتير المالك', eSales.length > 0 && eSales.every((x) => x.userId === empId));
  check('العامل ما يشوفش الربح', eSales.every((x) => x.profit === undefined));
  const ownerSale = (await owner.get(`/sales?userId=${ownerId}`)).data[0];
  check('العامل ممنوع من فتح فاتورة المالك', (await emp.get(`/sales/${ownerSale.id}`)).status === 403);
  const ep = (await emp.get(`/products/${P}`)).data;
  check('صفحة المنتج للعامل: المحل والمخزن والعبوات بدون التكلفة', ep.shopQty !== undefined && Array.isArray(ep.warehouse) && ep.packages.length === 2 && ep.avgCost === undefined && ep.stockValue === undefined, ep);
  const ed = (await emp.get(`/sales/${s1.data.id}`)).data;
  check('تفاصيل فاتورة الكرتونة للعامل: العبوة والمكان بدون التكلفة', ed.items[0].packName === 'كرتونة' && ed.items[0].packs === 1 && ed.items[0].costSnapshot === undefined);

  console.log('\n■ الشروحات أول مرة (المرحلة 7)');
  check('في الأول مفيش شروحات متشافة', ((await emp.get('/auth/me')).data.user.seenTips ?? []).length === 0);
  const tp1 = await emp.post('/auth/tips', { id: 'inv.shop' });
  await emp.post('/auth/tips', { id: 'inv.shop' });
  check('«فهمت» يتحفظ في حساب العامل (مرة واحدة)', tp1.status === 200 && JSON.stringify((await emp.get('/auth/me')).data.user.seenTips) === '["inv.shop"]');
  check('ومش بيأثر على المالك', !((await owner.get('/auth/me')).data.user.seenTips ?? []).includes('inv.shop'));
  check('اسم شرح غريب مرفوض', (await emp.post('/auth/tips', { id: '<script>' })).status === 400);
  check('إعادة عرض الشروحات', (await emp.post('/auth/tips/reset')).status === 200 && (await emp.get('/auth/me')).data.user.seenTips.length === 0);

  console.log('\n■ مئات العمليات العشوائية');
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  const R = (await owner.post('/products', { name: 'منتج عشوائي', purchasePrice: 3, sellingPrice: 5, openingQty: 200 })).data.id;
  const rp = (await owner.put(`/products/${R}/packages`, { packages: [{ name: 'كرتونة', pieces: 10 }, { name: 'شوال', pieces: 25 }] })).data.packages;
  await owner.post(`/products/${R}/adjust`, { quantity: 8, reason: 'x', location: 'WAREHOUSE', packSize: 10 });
  await owner.post(`/products/${R}/adjust`, { quantity: 4, reason: 'x', location: 'WAREHOUSE', packSize: 25 });
  let ok = 0;
  const saleIds: number[] = [];
  for (let i = 0; i < 300; i++) {
    const k = rp[rnd(2)];
    const op = rnd(7);
    let res: any;
    if (op === 0) {
      const q = 1 + rnd(5);
      res = await owner.post('/sales', { items: [{ productId: R, quantity: q }], payments: [{ paymentMethodId: cashPM, amount: q * 5 }] });
    }
    else if (op === 1) res = await owner.post('/sales', { items: [{ productId: R, quantity: 1, packageId: k.id }], payments: [{ paymentMethodId: cashPM, amount: k.price }] });
    else if (op === 2) res = await owner.post('/sales', { items: [{ productId: R, quantity: 1, packageId: k.id, location: 'WAREHOUSE' }], payments: [{ paymentMethodId: cashPM, amount: k.price }] });
    else if (op === 3) res = await owner.post('/stock/transfer', { productId: R, packSize: k.pieces, packs: 1 + rnd(2) });
    else if (op === 4) res = await owner.post('/stock/transfer', { productId: R, packSize: k.pieces, packs: 1, to: 'WAREHOUSE' });
    else if (op === 5) res = await owner.post(`/products/${R}/adjust`, { quantity: 1 + rnd(3), reason: 'عشوائي', location: 'WAREHOUSE', packSize: k.pieces });
    else if (saleIds.length) {
      const sid = saleIds[rnd(saleIds.length)];
      const sd2 = (await owner.get(`/sales/${sid}`)).data;
      const item = sd2.items?.[0];
      if (item && item.quantity - item.returnedQty > 0) res = await owner.post(`/sales/${sid}/returns`, { items: [{ saleItemId: item.id, quantity: item.packSize && rnd(2) ? item.packSize : 1 }], reason: 'عشوائي', refundMethod: 'CASH' });
    }
    if (res?.status === 200) {
      ok++;
      if (res.data?.invoiceNumber) saleIds.push(res.data.id);
    }
  }
  const all3 = await prisma.product.findMany({ include: { warehouseStock: true } });
  const bad = all3.filter((p) => !near(p.stockQty, p.shopQty + p.warehouseStock.reduce((a, w) => a + w.packs * w.packSize, 0), 0.0011));
  check(`القاعدة صحيحة بعد ${ok} عملية ناجحة: الإجمالي = المحل + المخزن لكل المنتجات`, ok > 150 && bad.length === 0, { ok, bad: bad.map((p) => p.name) });
  const sums = await prisma.stockMovement.groupBy({ by: ['productId'], _sum: { quantity: true } });
  const ledgerBad = all3.filter((p) => p.id !== 1 && !near(sums.find((x) => x.productId === p.id)?._sum.quantity ?? 0, p.stockQty, 0.0011));
  check('الإجمالي = مجموع دفتر الحركات لكل منتج', ledgerBad.length === 0, ledgerBad.map((p) => [p.name, p.stockQty]));
  const whSums = await prisma.stockMovement.groupBy({ by: ['productId', 'packSize'], where: { location: 'WAREHOUSE' }, _sum: { packs: true } });
  const whRows = await prisma.warehouseStock.findMany();
  const whBad = whRows.filter((w) => !near(whSums.find((x) => x.productId === w.productId && x.packSize === w.packSize)?._sum.packs ?? 0, w.packs, 1e-6));
  check('كراتين المخزن = مجموع حركات المخزن لكل حجم', whBad.length === 0, whBad);
  check('المخزن عمره ما نزل تحت الصفر', whRows.every((w) => w.packs >= 0));
} catch (e) {
  failures.push('استثناء غير متوقع');
  console.error(e);
} finally {
  server?.close();
  await prisma.$disconnect();
}

console.log(`\n${failures.length ? '✘' : '✔'} ${passed} فحص ناجح${failures.length ? ` — ${failures.length} فشل:\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
