// اختبار المرحلة 6ج: فاتورة المندوب بالكرتونة، توزيعها على المخزن والمحل، الخصم، الدفع (كاش/جزء/آجل)،
// منع التكرار، ذاكرة المورد، ومرتجع المشتريات من المخزن. قاعدة منفصلة لا تلمس بيانات المحل.
//   npm run test:purchase
import path from 'node:path';
import fs from 'node:fs';

const DB = path.resolve('prisma/data/test-purchase.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-purchase/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-purchase/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-purchase.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-purchase'), { recursive: true, force: true });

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
  console.log('\n■ ترقية قاعدة قديمة فيها فاتورة شراء');
  await initSchemaIfNeeded(fs.readFileSync(path.resolve('src/tests/fixtures/schema-v1.0.sql'), 'utf8'));
  const applied = await runMigrations(() => undefined);
  check('تطبيق الترقية 006', applied.includes('006_purchase_packages'), applied);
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
  await owner.post('/setup', { shopName: 'اختبار المشتريات', ownerName: 'المالك', ownerUsername: 'owner1', ownerPassword: 'owner-pass', employeeName: 'العامل', employeeUsername: 'emp1', employeePassword: 'emp-pass1' });
  await prisma.user.updateMany({ data: { mustChangePassword: false } });
  await owner.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  await emp.post('/auth/login', { username: 'emp1', password: 'emp-pass1' });
  const cashPM = ((await owner.get('/payment-methods')).data as any[]).find((p) => p.code === 'cash').id;
  const supA = (await owner.post('/suppliers', { name: 'مورد النور' })).data.id;
  const supB = (await owner.post('/suppliers', { name: 'مورد الأمل' })).data.id;
  const M = (await owner.post('/products', { name: 'مسحوق 3 كجم', purchasePrice: 90, sellingPrice: 120 })).data.id;
  const N = (await owner.post('/products', { name: 'مناديل', purchasePrice: 4, sellingPrice: 6 })).data.id;
  const raw = async (id: number) => prisma.product.findUniqueOrThrow({ where: { id }, include: { warehouseStock: true } });
  const wh = async (id: number, size: number) => (await prisma.warehouseStock.findUnique({ where: { productId_packSize: { productId: id, packSize: size } } }))?.packs ?? 0;
  const cash = async () => ((await owner.get('/cashboxes')).data as any[]).reduce((a, b) => a + b.balance, 0);
  const supBal = async (id: number) => (await prisma.supplierTransaction.aggregate({ where: { supplierId: id }, _sum: { amount: true } }))._sum.amount ?? 0;
  const boxId = ((await owner.get('/payment-methods')).data as any[]).find((p) => p.code === 'cash').cashboxId;
  check('إيداع رأس مال في الخزنة', (await owner.post('/cash/movements', { type: 'DEPOSIT', cashboxId: boxId, amount: 10000, note: 'رأس مال' })).status === 200);
  const cash0 = await cash();

  console.log('\n■ فاتورة بالكرتونة موزعة على المخزن والمحل');
  const byEmp = await emp.post('/purchases', { supplierId: supA, items: [{ productId: M, quantity: 1, unitCost: 90 }], receive: true });
  check('العامل يسجل الاستلام بس — بانتظار مراجعة المالك ومن غير أسعار', byEmp.status === 200 && (await prisma.purchase.findUniqueOrThrow({ where: { id: byEmp.data.id }, include: { items: true } })).status === 'REVIEW');
  await owner.post(`/purchases/${byEmp.data.id}/cancel`);
  const p1 = await owner.post('/purchases', {
    clientRef: 'pur-1',
    supplierId: supA,
    invoiceNumber: 'A-77',
    items: [
      { productId: M, quantity: 3, unitCost: 540, packSize: 6, packName: 'كرتونة', toWarehousePacks: 2 },
      { productId: N, quantity: 10, unitCost: 4 },
    ],
    discount: 0,
    plannedPaid: 1660,
    paymentMethodId: cashPM,
    receive: true,
  });
  check('الفاتورة اتسجلت (3 كراتين مسحوق × 540 + 10 مناديل × 4 = 1660)', p1.status === 200, p1.data);
  let m = await raw(M);
  check('المخزن: 2 كرتونة (6)، والمحل: كرتونة اتفتحت = 6 قطع', (await wh(M, 6)) === 2 && m.shopQty === 6 && m.stockQty === 18, m);
  check('تكلفة القطعة = 540 ÷ 6 = 90', near(m.avgCost, 90) && near(m.purchasePrice, 90));
  check('المناديل بالقطعة دخلت المحل', (await raw(N)).shopQty === 10);
  check('الكاش اتخصم 1660', near(cash0 - (await cash()), 1660));
  check('حساب المورد صفر (اتدفع كله)', near(await supBal(supA), 0));
  const pd = (await owner.get(`/purchases/${p1.data.id}`)).data;
  const lm = pd.items.find((i: any) => i.productId === M);
  check('سطر الفاتورة: 18 قطعة، 3 كراتين، 2 للمخزن', lm.quantity === 18 && lm.packs === 3 && lm.packSize === 6 && lm.toWarehousePacks === 2 && near(lm.lineTotal, 1620), lm);
  check('الكرتونة اتسجلت عبوة للمنتج من المورد ده', !!(await prisma.productPackage.findFirst({ where: { productId: M, pieces: 6, supplierId: supA } })));
  const mv = await prisma.stockMovement.findMany({ where: { referenceType: 'purchase', referenceId: p1.data.id, productId: M } });
  check('حركتين: مخزن +2 كرتونة ومحل +6 قطع', mv.length === 2 && mv.some((x) => x.location === 'WAREHOUSE' && x.packs === 2 && x.quantity === 12) && mv.some((x) => x.location === 'SHOP' && x.quantity === 6));
  const dup = await owner.post('/purchases', { clientRef: 'pur-1', supplierId: supA, items: [{ productId: M, quantity: 3, unitCost: 540, packSize: 6, toWarehousePacks: 2 }], plannedPaid: 0, receive: true });
  check('إعادة الإرسال بعد انقطاع النت لا تكرر الفاتورة', dup.data.duplicate === true && dup.data.id === p1.data.id && (await wh(M, 6)) === 2);

  console.log('\n■ الأخطاء المتوقعة');
  check('قطع للمخزن أكتر من الفاتورة مرفوض', (await owner.post('/purchases', { supplierId: supA, items: [{ productId: N, quantity: 5, unitCost: 4, toWarehousePacks: 6, warehousePackSize: 1 }], receive: true })).status === 400);
  check('نص كرتونة مرفوض', (await owner.post('/purchases', { supplierId: supA, items: [{ productId: M, quantity: 1.5, unitCost: 540, packSize: 6 }], receive: true })).status === 400);
  check('كراتين المخزن أكتر من الفاتورة مرفوض', (await owner.post('/purchases', { supplierId: supA, items: [{ productId: M, quantity: 2, unitCost: 540, packSize: 6, toWarehousePacks: 3 }], receive: true })).status === 400);
  check('الخصم أكبر من الفاتورة مرفوض', (await owner.post('/purchases', { supplierId: supA, items: [{ productId: N, quantity: 1, unitCost: 4 }], discount: 10, receive: true })).status === 400);
  check('المدفوع أكبر من الإجمالي مرفوض', (await owner.post('/purchases', { supplierId: supA, items: [{ productId: N, quantity: 1, unitCost: 4 }], plannedPaid: 5, paymentMethodId: cashPM, receive: true })).status === 400);

  console.log('\n■ مورد تاني بحجم كرتونة مختلف + خصم + دفع جزء');
  const cash1 = await cash();
  const p2 = await owner.post('/purchases', {
    supplierId: supB,
    items: [{ productId: M, quantity: 2, unitCost: 400, packSize: 4, toWarehousePacks: 2 }],
    discount: 80,
    plannedPaid: 300,
    paymentMethodId: cashPM,
    receive: true,
  });
  check('فاتورة 800 − خصم 80 = 720، مدفوع 300', p2.status === 200 && near((await owner.get(`/purchases/${p2.data.id}`)).data.total, 720), p2.data);
  check('المخزن فيه حجمين: 2 كرتونة (6) و2 كرتونة (4)', (await wh(M, 6)) === 2 && (await wh(M, 4)) === 2);
  m = await raw(M);
  // التكلفة بعد الخصم: 720 ÷ 8 = 90 للقطعة → المتوسط يفضل 90
  check('الخصم داخل في التكلفة: قطعة المورد التاني 90 بعد الخصم (100 قبله)', near(m.avgCost, 90) && near(m.purchasePrice, 90), m.avgCost);
  check('الخزنة اتخصم منها 300 بس', near(cash1 - (await cash()), 300));
  check('الباقي للمورد 420', near(await supBal(supB), 420));
  check('كرتونة 4 اتسجلت للمورد التاني', !!(await prisma.productPackage.findFirst({ where: { productId: M, pieces: 4, supplierId: supB } })));
  const p3 = await owner.post('/purchases', { supplierId: supB, items: [{ productId: N, quantity: 1, unitCost: 120, packSize: 24, toWarehousePacks: 0 }], plannedPaid: 0, receive: true });
  check('فاتورة آجل كلها: كرتونة اتفتحت للمحل كلها', p3.status === 200 && (await raw(N)).shopQty === 34 && near(await supBal(supB), 540));

  console.log('\n■ ذاكرة المورد');
  const memA = (await owner.get(`/suppliers/${supA}/last-items`)).data;
  check('المورد الأول: المسحوق كرتونة 6 بـ 540، جزء للمخزن', memA[M]?.packSize === 6 && near(memA[M].unitCost, 540) && near(memA[M].pieceCost, 90) && memA[M].toWarehouse === 'some', memA[M]);
  check('المناديل بالقطعة بـ 4', memA[N]?.packSize === null && near(memA[N].unitCost, 4));
  const memB = (await owner.get(`/suppliers/${supB}/last-items`)).data;
  check('المورد التاني: المسحوق كرتونة 4، كلها للمخزن', memB[M]?.packSize === 4 && memB[M].toWarehouse === 'all');
  const empMem = (await emp.get(`/suppliers/${supA}/last-items`)).data;
  check('ذاكرة المورد للعامل من غير أسعار', empMem[M]?.packSize === 6 && empMem[M].unitCost === undefined && empMem[M].pieceCost === undefined, empMem[M]);

  console.log('\n■ مرتجع المشتريات من المخزن');
  const items2 = (await owner.get(`/purchases/${p2.data.id}`)).data.items;
  const shopBefore = (await raw(M)).shopQty;
  const r1 = await owner.post(`/purchases/${p2.data.id}/returns`, { items: [{ purchaseItemId: items2[0].id, quantity: 4 }], reason: 'تالفة', refundMethod: 'CREDIT' });
  check('مرتجع كرتونة دخلت المخزن ← ترجع من المخزن تلقائيًا', r1.status === 200 && (await wh(M, 4)) === 1 && (await raw(M)).shopQty === shopBefore, r1.data);
  check('قيمة المرتجع بالتكلفة بعد الخصم: 4 × 90 = 360', near(r1.data.total, 360));
  check('حساب المورد قل 360', near(await supBal(supB), 180));
  check('مرتجع من المخزن مش كرتونة كاملة مرفوض', (await owner.post(`/purchases/${p2.data.id}/returns`, { items: [{ purchaseItemId: items2[0].id, quantity: 3, location: 'WAREHOUSE' }], reason: 'تالفة', refundMethod: 'CREDIT' })).status === 400);
  const r2 = await owner.post(`/purchases/${p1.data.id}/returns`, { items: [{ purchaseItemId: lm.id, quantity: 2, location: 'SHOP' }], reason: 'قطعتين مكسورين', refundMethod: 'CASH' });
  check('مرتجع قطع من المحل كاش', r2.status === 200 && (await raw(M)).shopQty === shopBefore - 2 && near(r2.data.total, 180));

  console.log('\n■ القاعدة الأساسية');
  const all = await prisma.product.findMany({ include: { warehouseStock: true } });
  const bad = all.filter((p) => !near(p.stockQty, p.shopQty + p.warehouseStock.reduce((a, w) => a + w.packs * w.packSize, 0), 0.0011));
  check('الإجمالي = المحل + المخزن لكل المنتجات', bad.length === 0, bad.map((p) => p.name));
  const sums = await prisma.stockMovement.groupBy({ by: ['productId'], _sum: { quantity: true } });
  check('الإجمالي = دفتر الحركات', all.every((p) => near(sums.find((x) => x.productId === p.id)?._sum.quantity ?? 0, p.stockQty, 0.0011)));
  const acts = (await prisma.auditLog.findMany({ where: { action: 'RECEIVE', entityType: 'purchase' } })).map((a) => JSON.parse(a.details ?? '{}'));
  check('سجل العمليات: الاستلام بالتوزيع على المخزن', acts.some((a) => a.toWarehouse?.some((w: any) => w.packs === 2 && w.packSize === 6)));
} catch (e) {
  failures.push('استثناء غير متوقع');
  console.error(e);
} finally {
  server?.close();
  await prisma.$disconnect();
}

console.log(`\n${failures.length ? '✘' : '✔'} ${passed} فحص ناجح${failures.length ? ` — ${failures.length} فشل:\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
