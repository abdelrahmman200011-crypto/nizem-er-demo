// اختبار طريقة شغل محل الحنفي (إجابات صاحب المحل):
// قطع فكة في المخزن وتجميعها في عبوات، تحديث سعر البيع من الفاتورة، استلام العامل ← مراجعة المالك،
// فتح كرتونة في المخزن، رصيد أول مدة، سعر الجملة، وصلاحيات العامل. قاعدة منفصلة لا تلمس بيانات المحل.
//   npm run test:shop
import path from 'node:path';
import fs from 'node:fs';

const DB = path.resolve('prisma/data/test-shop.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-shop/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-shop/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-shop.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-shop'), { recursive: true, force: true });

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
    console.log(`  ✘ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 500) : '');
  }
}
const near = (a: number, b: number, e = 0.011) => Math.abs(a - b) < e;

let server: any;
try {
  console.log('\n■ ترقية نسخة قديمة: صلاحيات العامل حسب طريقة المحل');
  await initSchemaIfNeeded(fs.readFileSync(path.resolve('src/tests/fixtures/schema-v1.0.sql'), 'utf8'));
  // نسخة قديمة فيها العامل بالصلاحيات القديمة (بيعمل خصم ومش بينقل ولا بيرجّع)
  await prisma.$executeRawUnsafe(`INSERT INTO "roles" ("id","name","displayName") VALUES (1,'owner','صاحب المحل'),(2,'employee','العامل')`);
  await prisma.$executeRawUnsafe(`INSERT INTO "permissions" ("id","key","description","group") VALUES (1,'sales.discount','خصم','المبيعات'),(2,'inventory.transfer','نقل','المخزون'),(3,'sales.return','مرتجع','المبيعات')`);
  await prisma.$executeRawUnsafe(`INSERT INTO "role_permissions" ("roleId","permissionId") VALUES (2,1)`);
  const applied = await runMigrations(() => undefined);
  const empRole = await prisma.role.findUniqueOrThrow({ where: { name: 'employee' } });
  const perm = async (k: string) => (await prisma.permission.findUniqueOrThrow({ where: { key: k } })).id;
  check('ترقيات 009 و 010 اتطبقت', applied.includes('009_purchase_wh_size') && applied.includes('010_wholesale_and_roles'), applied);
  const has = async (k: string) => (await prisma.rolePermission.count({ where: { roleId: empRole.id, permissionId: await perm(k) } })) === 1;
  check('العامل بقى ينقل من المخزن ويرجّع للزبون', (await has('inventory.transfer')) && (await has('sales.return')));
  check('العامل مايعملش خصم (لازم يرجع للمالك)', !(await has('sales.discount')));
  await seedBase();
  check('العامل ياخد «استلام بضاعة المندوب» (صلاحية جديدة)', await has('purchases.receive'));
  check('لكن مش «تسجيل المشتريات» ولا التكلفة', !(await has('purchases.manage')) && !(await has('products.view_cost')));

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
      return { status: r.status, data, text };
    };
    return { get: (u: string) => call('GET', u), post: (u: string, b?: unknown) => call('POST', u, b ?? {}), put: (u: string, b: unknown) => call('PUT', u, b) };
  }
  const owner = client();
  const emp = client();
  await owner.post('/setup', { shopName: 'محل الحنفي', ownerName: 'المالك', ownerUsername: 'owner1', ownerPassword: 'owner-pass', employeeName: 'العامل', employeeUsername: 'emp1', employeePassword: 'emp-pass1' });
  await prisma.user.updateMany({ data: { mustChangePassword: false } });
  await owner.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  await emp.post('/auth/login', { username: 'emp1', password: 'emp-pass1' });
  const box = ((await owner.get('/payment-methods')).data as any[]).find((p) => p.code === 'cash');
  await owner.post('/cash/movements', { type: 'DEPOSIT', cashboxId: box.cashboxId, amount: 20000 });
  const sup = (await owner.post('/suppliers', { name: 'مندوب النور' })).data.id;
  const A = (await owner.post('/products', { name: 'صابون أطباق', purchasePrice: 7, sellingPrice: 10 })).data.id;
  const B = (await owner.post('/products', { name: 'معطر جو', purchasePrice: 15, sellingPrice: 22 })).data.id;
  await owner.put(`/products/${B}/packages`, { packages: [{ name: 'نص دستة', pieces: 6 }] });
  const raw = async (id: number) => prisma.product.findUniqueOrThrow({ where: { id }, include: { warehouseStock: true } });
  const wh = async (id: number, size: number) => (await prisma.warehouseStock.findUnique({ where: { productId_packSize: { productId: id, packSize: size } } }))?.packs ?? 0;

  console.log('\n■ فاتورة المندوب: قطع للمخزن + تجميع + سعر البيع');
  const p1 = await owner.post('/purchases', {
    supplierId: sup,
    items: [
      { productId: A, quantity: 10, unitCost: 7.5, toWarehousePacks: 6, warehousePackSize: 1, sellingPrice: 11 },
      { productId: B, quantity: 18, unitCost: 15, toWarehousePacks: 2, warehousePackSize: 6 },
    ],
    plannedPaid: 345,
    paymentMethodId: box.id,
    receive: true,
  });
  check('الفاتورة اتسجلت (قطع مكتوبة قطع)', p1.status === 200, p1.data);
  check('صابون: 6 قطع فكة في المخزن و4 في المحل', (await wh(A, 1)) === 6 && (await raw(A)).shopQty === 4);
  check('معطر: 12 قطعة اتخزنوا 2 نص دستة، و6 في المحل', (await wh(B, 6)) === 2 && (await raw(B)).shopQty === 6 && (await raw(B)).stockQty === 18);
  check('سعر بيع الصابون اتغيّر لـ 11 مع الاستلام', (await raw(A)).sellingPrice === 11);
  const aud = await prisma.auditLog.findFirst({ where: { entityType: 'product', entityId: A, action: 'UPDATE' }, orderBy: { id: 'desc' } });
  check('تغيير السعر متسجل في سجل العمليات', (aud?.details ?? '').includes('"from":10') && (aud?.details ?? '').includes('purchase'));
  check('التخزين أكتر من الفاتورة مرفوض', (await owner.post('/purchases', { supplierId: sup, items: [{ productId: B, quantity: 10, unitCost: 15, toWarehousePacks: 2, warehousePackSize: 6 }], receive: true })).status === 400);
  const d1 = (await owner.get(`/purchases/${p1.data.id}`)).data;
  check('سطر الفاتورة فيه حجم التخزين', d1.items.find((i: any) => i.productId === B).whPackSize === 6);

  console.log('\n■ فتح كرتونة جوه المخزن ونقل القطع الفكة');
  const op = await emp.post('/stock/open-pack', { productId: B, packSize: 6, packs: 1, clientRef: 'op-1' });
  check('العامل فتح نص دستة في المخزن', op.status === 200, op.data);
  check('المخزن: 1 نص دستة + 6 قطع فكة، والإجمالي زي ما هو', (await wh(B, 6)) === 1 && (await wh(B, 1)) === 6 && (await raw(B)).stockQty === 18);
  check('إعادة الإرسال ما بتفتحش تاني', (await emp.post('/stock/open-pack', { productId: B, packSize: 6, packs: 1, clientRef: 'op-1' })).data.duplicate === true && (await wh(B, 6)) === 1);
  check('فتح أكتر من الموجود مرفوض', (await emp.post('/stock/open-pack', { productId: B, packSize: 6, packs: 5 })).status === 409);
  const tr = await emp.post('/stock/transfer', { productId: A, packSize: 1, packs: 4 });
  check('العامل نقل 4 قطع فكة من المخزن للمحل', tr.status === 200 && (await wh(A, 1)) === 2 && (await raw(A)).shopQty === 8, tr.data);

  console.log('\n■ استلام العامل ← مراجعة المالك');
  check('العامل مايشوفش قائمة المشتريات بالمبالغ', (await emp.get('/purchases')).status === 403);
  check('العامل يشوف أسماء الموردين بس (من غير أرصدة)', (await emp.get('/suppliers')).status === 403 && (await emp.get('/suppliers/names')).data.some((s: any) => s.id === sup && s.balance === undefined));
  const mem = (await emp.get(`/suppliers/${sup}/last-items`)).data;
  check('ذاكرة المورد للعامل: الحجم من غير أسعار', mem[B]?.whPackSize === 6 && mem[B].unitCost === undefined && mem[B].pieceCost === undefined, mem[B]);
  const stockBefore = (await raw(A)).stockQty;
  const cashBefore = ((await owner.get('/cashboxes')).data as any[]).reduce((a, b) => a + b.balance, 0);
  const r1 = await emp.post('/purchases', { supplierId: sup, invoiceNumber: '55', items: [{ productId: A, quantity: 12, unitCost: 99, toWarehousePacks: 12, warehousePackSize: 1, sellingPrice: 50 }], plannedPaid: 500, receive: true });
  check('العامل سجّل الاستلام', r1.status === 200, r1.data);
  const pr = await prisma.purchase.findUniqueOrThrow({ where: { id: r1.data.id }, include: { items: true } });
  check('الفاتورة «بانتظار المراجعة» ومن غير أسعار ولا دفع', pr.status === 'REVIEW' && pr.items[0].unitCost === 0 && pr.plannedPaid === 0 && pr.total === 0);
  check('المخزون والخزنة ماتغيروش قبل مراجعة المالك', (await raw(A)).stockQty === stockBefore && near(((await owner.get('/cashboxes')).data as any[]).reduce((a, b) => a + b.balance, 0), cashBefore));
  check('سعر البيع ماتغيرش من العامل', (await raw(A)).sellingPrice === 11);
  const nt = await prisma.notification.findFirst({ where: { entityType: 'purchase', entityId: r1.data.id } });
  check('المالك وصله تنبيه', nt?.audience === 'owner' && nt.title.includes('مراجعتك'));
  const mine = (await emp.get('/purchases/mine')).data;
  check('العامل يشوف استلاماته من غير مبالغ', mine[0].id === r1.data.id && mine[0].status === 'REVIEW' && mine[0].total === undefined && !JSON.stringify(mine).includes('unitCost'));
  check('العامل مايقدرش يأكد ولا يعدّل', (await emp.post(`/purchases/${r1.data.id}/receive`)).status === 403 && (await emp.put(`/purchases/${r1.data.id}`, { supplierId: sup, items: [] })).status === 403);
  check('المالك مايقدرش يأكد من غير أسعار', (await owner.post(`/purchases/${r1.data.id}/receive`)).data.code === 'MISSING_COST');
  const done = await owner.put(`/purchases/${r1.data.id}`, { supplierId: sup, invoiceNumber: '55', items: [{ productId: A, quantity: 12, unitCost: 7, toWarehousePacks: 12, warehousePackSize: 1 }], plannedPaid: 84, paymentMethodId: box.id, receive: true });
  check('المالك كتب الأسعار وأكد', done.status === 200, done.data);
  check('دلوقتي بس المخزن زاد 12 قطعة', (await wh(A, 1)) === 14 && (await prisma.purchase.findUniqueOrThrow({ where: { id: r1.data.id } })).status === 'RECEIVED');

  console.log('\n■ رصيد أول مدة');
  const C = (await owner.post('/products', { name: 'مناديل', purchasePrice: 4, sellingPrice: 6 })).data.id;
  check('العامل ممنوع من رصيد أول مدة', (await emp.post('/stock/initial', { items: [{ productId: C, shopQty: 5 }] })).status === 403);
  const ini = await owner.post('/stock/initial', { items: [{ productId: C, shopQty: 30, warehouse: [{ packSize: 24, packs: 3 }] }] });
  check('المحل 30 والمخزن 3 كرتونة (24)', ini.status === 200 && (await raw(C)).shopQty === 30 && (await wh(C, 24)) === 3 && (await raw(C)).stockQty === 102, ini.data);
  check('نفس الأرقام تاني = مفيش تغيير', (await owner.post('/stock/initial', { items: [{ productId: C, shopQty: 30, warehouse: [{ packSize: 24, packs: 3 }] }] })).data.changed === 0);
  await owner.post('/stock/initial', { items: [{ productId: C, shopQty: 25 }] });
  check('تصحيح الرقم بيسجل الفرق بس (−5)', (await raw(C)).shopQty === 25 && (await raw(C)).stockQty === 97);

  console.log('\n■ سعر الجملة لزباين معينين');
  await owner.put(`/products/${C}`, { name: 'مناديل', purchasePrice: 4, sellingPrice: 6, wholesalePrice: 5, isActive: true });
  check('سعر الجملة اتحفظ', (await owner.get(`/products/${C}`)).data.wholesalePrice === 5);
  const wc = (await owner.post('/customers', { name: 'سوبر ماركت الأمل', isWholesale: true })).data.id;
  const rc = (await owner.post('/customers', { name: 'زبون عادي' })).data.id;
  check('زبون الجملة متعلّم', ((await owner.get('/customers')).data as any[]).find((c) => c.id === wc)?.isWholesale === true);
  const s1 = await emp.post('/sales', { customerId: wc, items: [{ productId: C, quantity: 10 }], payments: [{ paymentMethodId: box.id, amount: 50 }] });
  check('زبون الجملة: 10 × 5 = 50 تلقائي', s1.status === 200 && (await owner.get(`/sales/${s1.data.id}`)).data.total === 50, s1.data);
  const s2 = await emp.post('/sales', { customerId: rc, items: [{ productId: C, quantity: 10 }], payments: [{ paymentMethodId: box.id, amount: 60 }] });
  check('الزبون العادي: 10 × 6 = 60', s2.status === 200 && (await owner.get(`/sales/${s2.data.id}`)).data.total === 60);
  check('العامل مايقدرش يدّي سعر الجملة لزبون عادي', (await emp.post('/sales', { customerId: rc, items: [{ productId: C, quantity: 1, unitPrice: 5 }], payments: [{ paymentMethodId: box.id, amount: 5 }] })).status === 403);
  check('والعامل مايعملش خصم', (await emp.post('/sales', { items: [{ productId: C, quantity: 1, discount: 1 }], payments: [{ paymentMethodId: box.id, amount: 5 }] })).status === 403);

  console.log('\n■ القاعدة الأساسية');
  const all = await prisma.product.findMany({ include: { warehouseStock: true } });
  check('الإجمالي = المحل + المخزن (بكل الأحجام والقطع الفكة)', all.every((p) => near(p.stockQty, p.shopQty + p.warehouseStock.reduce((a, w) => a + w.packs * w.packSize, 0), 0.0011)));
  const sums = await prisma.stockMovement.groupBy({ by: ['productId'], _sum: { quantity: true } });
  check('الإجمالي = دفتر الحركات', all.every((p) => near(sums.find((x) => x.productId === p.id)?._sum.quantity ?? 0, p.stockQty, 0.0011)));
} catch (e) {
  failures.push('استثناء غير متوقع');
  console.error(e);
} finally {
  server?.close();
  await prisma.$disconnect();
}

console.log(`\n${failures.length ? '✘' : '✔'} ${passed} فحص ناجح${failures.length ? ` — ${failures.length} فشل:\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
