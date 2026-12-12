// يوم شغل كامل في المحل من أول التسطيب: كل العمليات عن طريق الـ API زي البرنامج بالظبط،
// وبعد كل مرحلة نتأكد إن الأرقام متسقة (المخزون = الحركات، الخزنة = حركاتها، الديون، الأرباح)
// وإن العامل ما يشوفش أي سر (تكلفة/مكسب/خزنة). قاعدة منفصلة لا تلمس بيانات المحل.
//   npm run test:e2e
import path from 'node:path';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const DB = path.resolve('prisma/data/test-e2e.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-e2e/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-e2e/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-e2e.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-e2e'), { recursive: true, force: true });
execSync('npx prisma db push --skip-generate', { stdio: 'ignore', env: process.env });

const { prisma, r2 } = await import('../lib/core.js');
const { seedBase } = await import('../lib/bootstrap.js');
const { runMigrations } = await import('../lib/migrations.js');
const { cashboxBalance, customerBalance, supplierBalance } = await import('../lib/ledger.js');
const { createApp } = await import('../app.js');

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed++;
    console.log(`  ✔ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✘ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 600) : '');
  }
}
const near = (a: number, b: number, e = 0.011) => Math.abs(a - b) < e;

/** كل منتج: الإجمالي = المحل + المخزن = مجموع الحركات، ومفيش سالب */
async function invariants(label: string) {
  const ps = await prisma.product.findMany({ include: { warehouseStock: true } });
  const bad: any[] = [];
  for (const p of ps) {
    const wh = p.warehouseStock.reduce((a, w) => a + w.packs * w.packSize, 0);
    const mv = (await prisma.stockMovement.aggregate({ where: { productId: p.id }, _sum: { quantity: true } }))._sum.quantity ?? 0;
    if (!near(p.stockQty, p.shopQty + wh, 0.001) || !near(p.stockQty, mv, 0.001) || p.shopQty < -0.001 || p.warehouseStock.some((w) => w.packs < 0) || p.avgCost < 0) bad.push({ n: p.name, stock: p.stockQty, shop: p.shopQty, wh, mv, avg: p.avgCost });
  }
  check(`${label}: المخزون متسق لكل الأصناف`, bad.length === 0, bad);
  const boxes = await prisma.cashbox.findMany();
  const neg = [];
  for (const b of boxes) if ((await cashboxBalance(prisma, b.id)) < -0.004) neg.push(b.name);
  check(`${label}: مفيش خزنة بالسالب`, neg.length === 0, neg);
}

let server: any;
try {
  await runMigrations();
  await seedBase();
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = '';
    return async (method: string, url: string, body?: unknown) => {
      const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      let data: any = null;
      try {
        data = await r.json();
      } catch {
        /* */
      }
      return { status: r.status, data };
    };
  };
  const O = client();
  const W = client();

  console.log('\n■ التسطيب وأول دخول');
  check('قبل الإعداد: البرنامج يطلب الإعداد', (await O('GET', '/setup/status')).data?.needsSetup === true);
  let r = await O('POST', '/setup', { shopName: 'محل الحنفي', ownerName: 'أحمد', ownerUsername: 'ahmed', ownerPassword: 'Ahmed#2026x', employeeName: 'محمود', employeeUsername: 'mahmoud', employeePassword: 'Mahmoud#2026x' });
  check('الإعداد نجح', r.status === 200, r.data);
  check('الإعداد مرة تانية مرفوض', (await O('POST', '/setup', { shopName: 'x', ownerName: 'x', ownerUsername: 'xx', ownerPassword: 'Xx#123456789' })).status >= 400);
  check('دخول المالك', (await O('POST', '/auth/login', { username: 'ahmed', password: 'Ahmed#2026x' })).status === 200);
  check('كلمة سر غلط مرفوضة', (await W('POST', '/auth/login', { username: 'mahmoud', password: 'wrong-pass' })).status === 401);
  r = await W('POST', '/auth/login', { username: 'mahmoud', password: 'Mahmoud#2026x' });
  check('دخول العامل', r.status === 200);
  const wperms: string[] = r.data?.user?.permissions ?? [];
  check('صلاحيات العامل حسب المحل', wperms.includes('purchases.receive') && wperms.includes('inventory.transfer') && wperms.includes('sales.return') && !wperms.includes('sales.discount') && !wperms.includes('products.view_cost'), wperms);

  console.log('\n■ الأقسام والأصناف والعبوات');
  const cat = (await O('POST', '/categories', { name: 'منظفات', color: '#0ea5e9' })).data.id;
  const cat2 = (await O('POST', '/categories', { name: 'مناديل', color: '#ec4899' })).data.id;
  const mk = async (b: any) => {
    const x = await O('POST', '/products', { isActive: true, minStock: 0, warehouseMinPacks: 0, purchasePrice: 0, ...b });
    if (x.status !== 200) console.log('   product fail', x.data);
    return x.data.id as number;
  };
  const bril = await mk({ name: 'بريل 650', categoryId: cat, sellingPrice: 28, purchasePrice: 22, wholesalePrice: 25, barcode: '6221031493214', minStock: 10 });
  const clor = await mk({ name: 'كلور 1 لتر', categoryId: cat, sellingPrice: 15, purchasePrice: 11, minStock: 6 });
  const tissue = await mk({ name: 'مناديل 500', categoryId: cat2, sellingPrice: 30, purchasePrice: 24, wholesalePrice: 27 });
  const sponge = await mk({ name: 'إسفنج', categoryId: cat, sellingPrice: 5, purchasePrice: 3 });
  check('4 أصناف اتعملت', [bril, clor, tissue, sponge].every((x) => x > 0));
  check('باركود مكرر مرفوض', (await O('POST', '/products', { name: 'تكرار', sellingPrice: 1, barcode: '6221031493214' })).status >= 400);
  check('سعر بيع سالب مرفوض', (await O('POST', '/products', { name: 'سالب', sellingPrice: -5 })).status >= 400);
  check('اسم فاضي مرفوض', (await O('POST', '/products', { name: ' ', sellingPrice: 5 })).status >= 400);
  await O('PUT', `/products/${bril}/packages`, { packages: [{ name: 'كرتونة', pieces: 24, supplierId: null, barcode: '16221031493211', sellPrice: null }, { name: 'دستة', pieces: 12, supplierId: null, barcode: null, sellPrice: 320 }] });
  await O('PUT', `/products/${tissue}/packages`, { packages: [{ name: 'شوال', pieces: 10, supplierId: null, barcode: null, sellPrice: null }] });
  await O('PUT', `/products/${clor}/packages`, { packages: [{ name: 'كرتونة', pieces: 12, supplierId: null, barcode: null, sellPrice: null }] });
  const P = async (id: number) => (await O('GET', `/products/${id}`)).data;
  check('العبوات اتسجلت', (await P(bril)).packages?.length === 2);
  check('باركود الكرتونة يجيب الصنف والعبوة', (await O('GET', '/products/scan?code=16221031493211')).data?.package?.pieces === 24);

  console.log('\n■ الرصيد الأول');
  r = await O('POST', '/stock/initial', {
    items: [
      { productId: bril, shopQty: 20, warehouse: [{ packSize: 24, packs: 3 }] },
      { productId: clor, shopQty: 10, warehouse: [{ packSize: 12, packs: 2 }] },
      { productId: tissue, shopQty: 15, warehouse: [] },
      { productId: sponge, shopQty: 30, warehouse: [{ packSize: 1, packs: 12 }] },
    ],
  });
  check('الرصيد الأول اتسجل', r.status === 200 && r.data.changed >= 4, r.data);
  check('العامل ما يقدرش يسجل رصيد أول', (await W('POST', '/stock/initial', { items: [{ productId: bril, shopQty: 999 }] })).status === 403);
  check('بريل: 20 محل + 3 كراتين = 92', (await P(bril)).stockQty === 92);
  await invariants('بعد الرصيد الأول');

  console.log('\n■ الموردين والعملاء');
  const sup = (await O('POST', '/suppliers', { name: 'النور للمنظفات', openingBalance: 500 })).data.id;
  const sup2 = (await O('POST', '/suppliers', { name: 'الأمل' })).data.id;
  check('رصيد المورد الافتتاحي 500', near(await supplierBalance(prisma, sup), 500));
  const cWhole = (await O('POST', '/customers', { name: 'الحاج سيد', creditEnabled: true, creditLimit: 1000, isWholesale: true, isActive: true })).data.id;
  const cCredit = (await O('POST', '/customers', { name: 'أم محمد', creditEnabled: true, creditLimit: 100, isActive: true, openingBalance: 40 })).data.id;
  const cCash = (await O('POST', '/customers', { name: 'زبون عادي', creditEnabled: false, isActive: true })).data.id;
  check('رصيد أم محمد الافتتاحي 40', near(await customerBalance(prisma, cCredit), 40));
  const methods = (await O('GET', '/payment-methods')).data;
  const cash = methods.find((m: any) => m.code === 'cash').id;
  const card = methods.find((m: any) => m.code === 'card').id;
  const boxes = (await O('GET', '/cashboxes')).data;
  const cashBox = boxes.find((b: any) => b.isCash).id;
  const bankBox = boxes.find((b: any) => !b.isCash).id;

  console.log('\n■ المشتريات (المالك): كاش جزئي + خصم + توزيع + سعر بيع جديد');
  check('شراء بالكاش من خزنة فاضية مرفوض', (await O('POST', '/purchases', { supplierId: sup, discount: 0, plannedPaid: 100, paymentMethodId: cash, receive: true, items: [{ productId: clor, quantity: 1, unitCost: 132, packSize: 12, packName: 'كرتونة', toWarehousePacks: 1 }] })).status === 409);
  // إيداع رأس مال في الخزنة
  check('إيداع في الخزنة', (await O('POST', '/cash/movements', { type: 'DEPOSIT', cashboxId: cashBox, amount: 2000, note: 'رأس مال' })).status === 200);
  r = await O('POST', '/purchases', {
    supplierId: sup,
    invoiceNumber: 'A-1',
    discount: 30,
    plannedPaid: 500,
    paymentMethodId: cash,
    receive: true,
    clientRef: 'pur-1',
    items: [
      { productId: bril, quantity: 2, unitCost: 600, packSize: 24, packName: 'كرتونة', toWarehousePacks: 2, sellingPrice: 31 },
      { productId: sponge, quantity: 24, unitCost: 3.5, toWarehousePacks: 3, warehousePackSize: 6 },
      { productId: tissue, quantity: 2, unitCost: 250, packSize: 10, packName: 'شوال', toWarehousePacks: 1, warehousePackSize: 10 },
    ],
  });
  check('فاتورة الشراء اتسجلت واستلمت', r.status === 200, r.data);
  const pur1 = r.data.id;
  check('نفس الفاتورة تاني ما تتكررش', (await O('POST', '/purchases', { supplierId: sup, discount: 0, plannedPaid: 0, receive: true, clientRef: 'pur-1', items: [{ productId: clor, quantity: 1, unitCost: 5 }] })).data?.duplicate === true);
  const gross = 1200 + 84 + 500;
  check('إجمالي المورد = المجموع − الخصم − المدفوع + الافتتاحي', near(await supplierBalance(prisma, sup), 500 + gross - 30 - 500), await supplierBalance(prisma, sup));
  check('الخزنة نقصت 500', near(await cashboxBalance(prisma, cashBox), 1500));
  const b1 = await P(bril);
  check('بريل: سعر البيع بقى 31', b1.sellingPrice === 31);
  check('بريل: 5 كراتين في المخزن', b1.warehouse.find((w: any) => w.packSize === 24)?.packs === 5);
  const pieceCost = (600 * (1 - 30 / gross)) / 24;
  check('متوسط تكلفة بريل اتحسب بالخصم', near(b1.avgCost, (92 * 22 + 48 * pieceCost) / 140, 0.01), { avg: b1.avgCost, exp: (92 * 22 + 48 * pieceCost) / 140 });
  const s1 = await P(sponge);
  check('إسفنج: 3 عبوات نص دستة + 12 فكة في المخزن و36 في المحل', s1.warehouse.find((w: any) => w.packSize === 6)?.packs === 3 && s1.warehouse.find((w: any) => w.packSize === 1)?.packs === 12 && s1.shopQty === 36, s1.warehouse);
  check('مناديل: شوال مخزن + 10 محل', (await P(tissue)).shopQty === 25);
  check('توزيع أكتر من الكمية مرفوض', (await O('POST', '/purchases', { supplierId: sup, discount: 0, plannedPaid: 0, receive: true, items: [{ productId: sponge, quantity: 10, unitCost: 3, toWarehousePacks: 2, warehousePackSize: 6 }] })).status === 400);
  check('خصم أكبر من الفاتورة مرفوض', (await O('POST', '/purchases', { supplierId: sup, discount: 999, plannedPaid: 0, receive: true, items: [{ productId: sponge, quantity: 10, unitCost: 3 }] })).status === 400);
  await invariants('بعد الشراء');

  console.log('\n■ العامل يستلم من غير أسعار ← المالك يكمّل');
  r = await W('POST', '/purchases', { supplierId: sup2, discount: 0, plannedPaid: 0, receive: false, items: [{ productId: clor, quantity: 2, unitCost: 0, packSize: 12, packName: 'كرتونة', toWarehousePacks: 1 }] });
  check('استلام العامل اتسجل بانتظار المراجعة', r.status === 200, r.data);
  const rev = r.data.id;
  check('المخزون ما اتغيرش قبل المراجعة', (await P(clor)).stockQty === 34);
  check('العامل ما يشوفش فواتير الشراء', (await W('GET', '/purchases')).status === 403);
  check('العامل ما يشوفش تفاصيل الفاتورة', (await W('GET', `/purchases/${rev}`)).status === 403);
  const mine = (await W('GET', '/purchases/mine')).data;
  check('العامل يشوف استلامه من غير فلوس', mine.length === 1 && mine[0].status === 'REVIEW' && !('total' in mine[0]), mine);
  check('العامل ما يقدرش يأكد الاستلام', (await W('POST', `/purchases/${rev}/receive`, {})).status === 403);
  check('المالك ما يقدرش يأكد من غير أسعار', (await O('POST', `/purchases/${rev}/receive`, {})).status >= 400);
  r = await O('PUT', `/purchases/${rev}`, { supplierId: sup2, discount: 0, plannedPaid: 0, receive: true, items: [{ productId: clor, quantity: 2, unitCost: 150, packSize: 12, packName: 'كرتونة', toWarehousePacks: 1, sellingPrice: 17 }] });
  check('المالك كمّل الأسعار وأكد', r.status === 200, r.data);
  const c1 = await P(clor);
  check('كلور: 12 للمحل + 3 كراتين في المخزن، وسعره 17', c1.shopQty === 22 && c1.warehouse.find((w: any) => w.packSize === 12)?.packs === 3 && c1.sellingPrice === 17, c1);
  check('مديونية المورد التاني 300', near(await supplierBalance(prisma, sup2), 300));
  await invariants('بعد مراجعة الاستلام');

  console.log('\n■ البيع: كاش، بطاقة، كرتونة، دستة بسعر خاص، جملة، آجل');
  const sale = async (c: typeof O, b: any) => {
    const x = await c('POST', '/sales', { discount: 0, allowNegative: false, ...b });
    if (x.status === 200 && x.data?.id && !x.data.duplicate) x.data = { ...x.data, ...(await O('GET', `/sales/${x.data.id}`)).data };
    return x;
  };
  r = await sale(W, { clientRef: 's-1', items: [{ productId: bril, quantity: 2 }, { productId: sponge, quantity: 3 }], payments: [{ paymentMethodId: cash, amount: 77 }] });
  check('فاتورة كاش من العامل (2×31 + 3×5 = 77)', r.status === 200 && near(r.data.total, 77), r.data);
  const sale1 = r.data;
  check('نفس الفاتورة تاني ما تتكررش', (await sale(W, { clientRef: 's-1', items: [{ productId: bril, quantity: 2 }], payments: [{ paymentMethodId: cash, amount: 62 }] })).data?.duplicate === true);
  const brilPk = (await P(bril)).packages;
  const carton = brilPk.find((k: any) => k.pieces === 24);
  const dozen = brilPk.find((k: any) => k.pieces === 12);
  r = await sale(W, { items: [{ productId: bril, quantity: 1, packageId: carton.id, location: 'WAREHOUSE' }], payments: [{ paymentMethodId: card, amount: 744 }] });
  check('كرتونة مقفولة من المخزن بالبطاقة (24×31=744)', r.status === 200 && near(r.data.total, 744), r.data);
  check('البطاقة راحت خزنة البنك', near(await cashboxBalance(prisma, bankBox), 744));
  r = await sale(W, { items: [{ productId: bril, quantity: 1, packageId: dozen.id }], payments: [{ paymentMethodId: cash, amount: 320 }] });
  check('دستة من المحل بسعرها الخاص 320', r.status === 200 && near(r.data.total, 320), r.data);
  check('سعر الدستة غلط من العامل مرفوض', (await sale(W, { items: [{ productId: bril, quantity: 1, packageId: dozen.id, unitPrice: 300 }], payments: [{ paymentMethodId: cash, amount: 300 }] })).status === 403);
  r = await sale(W, { customerId: cWhole, items: [{ productId: bril, quantity: 2 }, { productId: tissue, quantity: 1, packageId: (await P(tissue)).packages[0].id }], payments: [{ paymentMethodId: cash, amount: 320 }] });
  check('زبون جملة: بريل 25 وشوال 10×27 = 320', r.status === 200 && near(r.data.total, 320), r.data);
  check('العامل ما يقدرش يبيع آجل', (await sale(W, { customerId: cCredit, items: [{ productId: clor, quantity: 2 }], payments: [] })).status === 403);
  check('العامل ما يقدرش يدّي خصم', (await sale(W, { discount: 5, items: [{ productId: clor, quantity: 2 }], payments: [{ paymentMethodId: cash, amount: 29 }] })).status === 403);
  check('العامل ما يقدرش يغير السعر', (await sale(W, { items: [{ productId: clor, quantity: 1, unitPrice: 10 }], payments: [{ paymentMethodId: cash, amount: 10 }] })).status === 403);
  check('بيع أكتر من المحل مرفوض', (await sale(W, { items: [{ productId: tissue, quantity: 9999 }], payments: [{ paymentMethodId: cash, amount: 1 }] })).status >= 400);
  check('مدفوع أقل من غير زبون مرفوض', (await sale(O, { items: [{ productId: clor, quantity: 1 }], payments: [{ paymentMethodId: cash, amount: 5 }] })).status >= 400);
  check('كمية صفر مرفوضة', (await sale(O, { items: [{ productId: clor, quantity: 0 }], payments: [] })).status >= 400);
  check('آجل فوق الحد مرفوض', (await sale(O, { customerId: cCredit, items: [{ productId: tissue, quantity: 4 }], payments: [] })).status >= 400);
  r = await sale(O, { customerId: cCredit, items: [{ productId: clor, quantity: 3 }], payments: [{ paymentMethodId: cash, amount: 20 }] });
  check('المالك باع آجل جزئي (51 دفع 20)', r.status === 200 && near(r.data.total, 51), r.data);
  check('دين أم محمد = 40 + 31', near(await customerBalance(prisma, cCredit), 71));
  r = await sale(O, { discount: 2, items: [{ productId: clor, quantity: 2 }], payments: [{ paymentMethodId: cash, amount: 32 }] });
  check('المالك يدّي خصم (34−2)', r.status === 200 && near(r.data.total, 32), r.data);
  await invariants('بعد البيع');

  console.log('\n■ المرتجع والإلغاء');
  const s1d = (await W('GET', `/sales/${sale1.id}`)).data;
  const it = s1d.items.find((i: any) => i.productId === sponge);
  r = await W('POST', `/sales/${sale1.id}/returns`, { items: [{ saleItemId: it.id, quantity: 2 }], reason: 'الزبون رجعهم', refundMethod: 'CASH', paymentMethodId: cash });
  check('العامل رجّع 2 إسفنج', r.status === 200, r.data);
  check('مرتجع أكتر من المباع مرفوض', (await W('POST', `/sales/${sale1.id}/returns`, { items: [{ saleItemId: it.id, quantity: 5 }], reason: 'غلط غلط', refundMethod: 'CASH', paymentMethodId: cash })).status >= 400);
  check('طلب إلغاء فاتورة عليها مرتجع مرفوض من البداية', (await W('POST', `/sales/${sale1.id}/cancel`, { reason: 'فاتورة غلط' })).status === 400);
  const toCancel = (await sale(W, { items: [{ productId: sponge, quantity: 1 }], payments: [{ paymentMethodId: cash, amount: 5 }] })).data;
  r = await W('POST', `/sales/${toCancel.id}/cancel`, { reason: 'فاتورة غلط' });
  check('العامل يطلب إلغاء بس', r.data?.status === 'PENDING_APPROVAL', r.data);
  const appr = (await O('GET', '/approvals')).data;
  const pend = (Array.isArray(appr) ? appr : appr?.rows ?? []).find((a: any) => a.status === 'PENDING');
  check('المالك شايف طلب الإلغاء', !!pend, appr);
  if (pend) {
    const ap = await O('POST', `/approvals/${pend.id}/approve`, {});
    check('المالك وافق على الإلغاء', ap.status === 200, ap);
  }
  const s1after = (await O('GET', `/sales/${toCancel.id}`)).data;
  check('الفاتورة اتلغت', s1after.status === 'CANCELLED', s1after.status);
  await invariants('بعد المرتجع والإلغاء');

  console.log('\n■ النقل وفتح الكراتين والتسوية');
  r = await W('POST', '/stock/transfer', { productId: bril, packSize: 24, packs: 1, to: 'SHOP', clientRef: 't-1' });
  check('العامل نقل كرتونة للمحل', r.status === 200, r.data);
  check('نفس النقل تاني ما يتكررش', (await W('POST', '/stock/transfer', { productId: bril, packSize: 24, packs: 1, to: 'SHOP', clientRef: 't-1' })).data?.duplicate === true);
  r = await W('POST', '/stock/open-pack', { productId: clor, packSize: 12, packs: 1, clientRef: 'o-1' });
  check('العامل فتح كرتونة كلور في المخزن', r.status === 200, r.data);
  r = await W('POST', '/stock/transfer', { productId: clor, packSize: 1, packs: 5, to: 'SHOP', clientRef: 't-2' });
  check('نقل 5 قطع فكة للمحل', r.status === 200, r.data);
  check('نقل أكتر من الموجود مرفوض', (await W('POST', '/stock/transfer', { productId: clor, packSize: 12, packs: 50, to: 'SHOP' })).status >= 400);
  check('العامل ما يقدرش يسوّي', (await W('POST', `/products/${clor}/adjust`, { quantity: -1, reason: 'تالف تالف', location: 'SHOP' })).status === 403);
  r = await O('POST', `/products/${clor}/adjust`, { quantity: -1, reason: 'زجاجة اتكسرت', location: 'SHOP' });
  check('المالك سوّى قطعة تالفة', r.status === 200, r.data);
  await invariants('بعد النقل والتسوية');

  console.log('\n■ الجرد');
  r = await W('POST', '/stock-counts', { mode: 'all', location: 'SHOP' });
  check('العامل بدأ جرد المحل', r.status === 200, r.data);
  const scId = r.data.id;
  const sc = (await W('GET', `/stock-counts/${scId}`)).data;
  const scItems = sc.items ?? [];
  check('الجرد فيه كل الأصناف', scItems.length === 4, scItems.length);
  const sponItem = scItems.find((i: any) => i.productId === sponge);
  const sponBefore = (await P(sponge)).shopQty;
  r = await W('PUT', `/stock-counts/${scId}/items`, { items: [{ id: sponItem.id, actualQty: sponBefore - 1, prev: null }] });
  check('العامل عدّ الإسفنج', r.status === 200, r.data);
  check('العامل ما يشوفش قيمة الفروق', !JSON.stringify((await W('GET', `/stock-counts/${scId}`)).data).includes('diffValue'));
  check('العامل بعت الجرد', (await W('POST', `/stock-counts/${scId}/submit`, {})).status === 200);
  check('العامل ما يعتمدش', (await W('POST', `/stock-counts/${scId}/approve`, {})).status === 403);
  check('المالك اعتمد', (await O('POST', `/stock-counts/${scId}/approve`, {})).status === 200);
  check('الفرق اتطبق (−1)', (await P(sponge)).shopQty === sponBefore - 1);
  await invariants('بعد الجرد');

  console.log('\n■ الفلوس: تحصيل، سداد مورد، مرتجع مورد، مصروف، سحب، إغلاق يوم');
  check('تحصيل 50 من أم محمد', (await O('POST', `/customers/${cCredit}/payments`, { amount: 50, paymentMethodId: cash })).status === 200);
  check('دين أم محمد 21', near(await customerBalance(prisma, cCredit), 21));
  check('تحصيل أكتر من الدين مرفوض', (await O('POST', `/customers/${cCredit}/payments`, { amount: 500, paymentMethodId: cash })).status >= 400);
  check('سداد 300 للمورد', (await O('POST', `/suppliers/${sup}/payments`, { amount: 300, paymentMethodId: cash })).status === 200);
  const pd = (await O('GET', `/purchases/${pur1}`)).data;
  const spIt = pd.items.find((i: any) => i.productId === sponge);
  r = await O('POST', `/purchases/${pur1}/returns`, { items: [{ purchaseItemId: spIt.id, quantity: 6 }], reason: 'تالفين من المورد', refundMethod: 'CREDIT' });
  check('مرتجع 6 إسفنج للمورد من حسابه', r.status === 200, r.data);
  const expCats = (await O('GET', '/expense-categories')).data;
  r = await O('POST', '/expenses', { categoryId: expCats[0].id, amount: 100, description: 'كهربا', paymentMethodId: cash });
  check('مصروف 100', r.status === 200, r.data);
  check('العامل ما يسجلش مصروف', (await W('POST', '/expenses', { categoryId: expCats[0].id, amount: 5, description: 'شاي', paymentMethodId: cash })).status === 403);
  check('سحب شخصي أكتر من الخزنة مرفوض', (await O('POST', '/cash/movements', { type: 'WITHDRAWAL', cashboxId: cashBox, amount: 999999 })).status >= 400);
  const cashNow = await cashboxBalance(prisma, cashBox);
  r = await O('POST', '/cash/closing', { cashboxId: cashBox, actualAmount: r2(cashNow - 5), reason: 'عجز بسيط' });
  check('إغلاق اليوم بعجز 5', r.status === 200, r.data);
  await invariants('بعد الفلوس');

  console.log('\n■ الأرقام: لوحة التحكم والتقارير');
  const dash = (await O('GET', '/dashboard')).data;
  const sales = await prisma.sale.findMany({ where: { status: 'COMPLETED' }, include: { items: true } });
  const totalSales = r2(sales.reduce((a, s) => a + s.total, 0));
  check('لوحة التحكم: مبيعات اليوم = مجموع الفواتير السليمة', !!dash?.today && near(dash.today.salesTotal, totalSales) , { dash: dash?.today?.salesTotal, totalSales });
  check('ديون العملاء في اللوحة = الحساب', near(dash.customerDebts, (await customerBalance(prisma, cWhole)) + (await customerBalance(prisma, cCredit)) + (await customerBalance(prisma, cCash))), dash.customerDebts);
  check('مستحقات الموردين في اللوحة = الحساب', near(dash.supplierDues, (await supplierBalance(prisma, sup)) + (await supplierBalance(prisma, sup2))), dash.supplierDues);
  const sum = (await O('GET', '/reports/summary?from=2000-01-01&to=2100-01-01')).data;
  check('تقرير الملخص بيرجع', !!sum, sum);
  const wDash = (await W('GET', '/dashboard')).data;
  check('لوحة العامل محدودة (من غير ربح)', wDash?.limited === true && !JSON.stringify(wDash).includes('Profit'), wDash);

  console.log('\n■ أسرار المالك: العامل ما يشوفش أي تكلفة أو فلوس');
  const leak = (x: any) => /purchasePrice|avgCost|unitCost|pieceCost|stockValue|grossProfit|profit|"cost"/i.test(JSON.stringify(x ?? ''));
  check('قائمة المنتجات من غير تكلفة', !leak((await W('GET', '/products?status=active')).data));
  check('صفحة منتج من غير تكلفة', !leak((await W('GET', `/products/${bril}`)).data));
  check('حركة الصنف من غير تكلفة', !leak((await W('GET', `/products/${bril}/movements`)).data));
  check('مسح الباركود من غير تكلفة', !leak((await W('GET', '/products/scan?code=6221031493214')).data));
  check('فاتورة بيع من غير تكلفة', !leak((await W('GET', `/sales/${sale1.id}`)).data));
  check('ذاكرة المورد من غير أسعار', !leak((await W('GET', `/suppliers/${sup}/last-items`)).data));
  check('نظرة الموبايل من غير فلوس', !/cashbox|profit|avgCost/i.test(JSON.stringify((await W('GET', '/mobile/overview')).data ?? '')), (await W('GET', '/mobile/overview')).data);
  for (const [u, n] of [
    ['/reports/summary', 'التقارير'],
    ['/reports/products', 'أرباح المنتجات'],
    ['/cashboxes', 'الخزن'],
    ['/cash/day', 'حركة اليوم'],
    ['/suppliers', 'الموردين'],
    ['/customers/' + cCredit + '/statement', 'كشف حساب زبون'],
    ['/expenses', 'المصروفات'],
    ['/audit', 'سجل العمليات'],
    ['/users', 'المستخدمين'],
    ['/settings', 'الإعدادات'],
    ['/backups', 'النسخ'],
    ['/ai/settings', 'إعدادات الذكاء'],
  ] as const) {
    const x = await W('GET', u);
    check(`العامل ممنوع من ${n}`, x.status === 403, x.status);
  }
  const wc = (await W('GET', '/customers')).data;
  check('العامل يشوف الزباين من غير ديونهم', Array.isArray(wc) && !JSON.stringify(wc).match(/"balance"|totalDebit/), wc?.[0]);
  const ws = (await W('GET', '/sales?from=2000-01-01')).data;
  check('العامل يشوف فواتيره بس', Array.isArray(ws) && ws.every((s: any) => s.userName === 'محمود' || s.userId === undefined), ws?.map((s: any) => s.userName));

  console.log('\n■ فتح الكرتونة لوحده وقت البيع');
  {
    const t0 = await P(tissue);
    const sack = t0.packages[0].id;
    const whSacks = t0.warehouse.find((w: any) => w.packSize === 10)?.packs ?? 0;
    check('المناديل: في شوال في المخزن قبل التجربة', whSacks >= 1, t0.warehouse);
    r = await W('POST', '/sales', { items: [{ productId: tissue, quantity: t0.shopQty + 3 }], payments: [{ paymentMethodId: cash, amount: r2((t0.shopQty + 3) * t0.sellingPrice) }] });
    check('بيع أكتر من المحل نجح بفتح شوال لوحده', r.status === 200 && r.data.opened?.length === 1 && r.data.opened[0].packSize === 10 && r.data.opened[0].packs === 1, r.data);
    const t1 = await P(tissue);
    check('المحل فضل فيه 7 والمخزن نقص شوال', t1.shopQty === 7 && (t1.warehouse.find((w: any) => w.packSize === 10)?.packs ?? 0) === whSacks - 1, { shop: t1.shopQty, wh: t1.warehouse });
    check('الفتح متسجل في السجل', !!(await prisma.auditLog.findFirst({ where: { action: 'AUTO_OPEN' } })));
    // القطع الفكة الأول
    const s0 = await P(sponge);
    const loose = s0.warehouse.find((w: any) => w.packSize === 1)?.packs ?? 0;
    r = await W('POST', '/sales', { items: [{ productId: sponge, quantity: s0.shopQty + 2 }], payments: [{ paymentMethodId: cash, amount: r2((s0.shopQty + 2) * 5) }] });
    check('الإسفنج: فتح قطعتين فكة بس (مش عبوة نص دستة)', r.status === 200 && r.data.opened?.length === 1 && r.data.opened[0].packSize === 1 && r.data.opened[0].packs === 2, { opened: r.data?.opened, loose });
    // نفس الفاتورة فيها كرتونة من المخزن: ما نفتحهاش للمحل
    const b0 = await P(bril);
    const cartons = b0.warehouse.find((w: any) => w.packSize === 24)?.packs ?? 0;
    const cartonPk = b0.packages.find((k: any) => k.pieces === 24).id;
    r = await O('POST', '/sales', { items: [{ productId: bril, quantity: cartons, packageId: cartonPk, location: 'WAREHOUSE' }, { productId: bril, quantity: b0.shopQty + 1 }], payments: [], customerId: (await O('POST', '/customers', { name: 'آجل مفتوح', creditEnabled: true, creditLimit: 0, isActive: true })).data.id });
    check('مايفتحش كرتونة محجوزة لبيع المخزن في نفس الفاتورة', r.status === 409, r);
    // الإعداد مقفول
    await O('PUT', '/settings', { auto_open_packs: false });
    const t2 = await P(tissue);
    r = await W('POST', '/sales', { items: [{ productId: tissue, quantity: t2.shopQty + 1 }], payments: [{ paymentMethodId: cash, amount: r2((t2.shopQty + 1) * t2.sellingPrice) }] });
    check('لما الإعداد مقفول: البيع أكتر من المحل مرفوض', r.status === 409, r);
    await O('PUT', '/settings', { auto_open_packs: true });
    check('العامل شايف إعداد الفتح التلقائي', (await W('GET', '/auth/me')).data?.settings?.auto_open_packs === 'true');
  }
  await invariants('بعد الفتح التلقائي');

  console.log('\n■ الفاتورة على واتساب');
  {
    const cPh = (await O('POST', '/customers', { name: 'زبون برقم', phone: '01012345678', creditEnabled: false, isActive: true })).data.id;
    r = await sale(W, { customerId: cPh, items: [{ productId: sponge, quantity: 1 }], payments: [{ paymentMethodId: cash, amount: 5 }] });
    check('الفاتورة فيها رقم الزبون', r.data?.customerPhone === '01012345678', r.data?.customerPhone);
    check('العامل ما بيوصلوش رصيد الزبون', (await W('GET', `/sales/${r.data.id}`)).data?.customerBalance === undefined);
    const own = (await O('GET', `/sales/${r.data.id}`)).data;
    check('المالك بيوصله رصيد الزبون', typeof own.customerBalance === 'number');
  }

  console.log('\n■ الطلبية (اطلب من المندوب)');
  {
    const low = await mk({ name: 'معطر خلصان', categoryId: cat, sellingPrice: 40, purchasePrice: 30, minStock: 4 });
    r = await O('POST', '/purchases', { supplierId: sup2, discount: 0, plannedPaid: 0, receive: true, items: [{ productId: low, quantity: 2, unitCost: 30, toWarehousePacks: 0 }] });
    check('اشترينا قطعتين من «الأمل»', r.status === 200, r.data);
    check('العامل ممنوع من الطلبية', (await W('GET', '/reorder')).status === 403);
    const groups = (await O('GET', '/reorder')).data;
    const g2 = groups.find((g: any) => g.supplierId === sup2);
    const line = g2?.lines.find((l: any) => l.productId === low);
    check('الصنف الناقص ظاهر تحت مورده', !!line && line.reason === 'المحل ناقص والمخزن فاضي' && line.packs >= 1, { g2, groups: groups.map((g: any) => g.supplierName) });
    check('سعر آخر شراء موجود للمالك', line?.unitCost === 30, line);
    const before = (await P(low)).stockQty;
    r = await O('POST', '/purchases', { supplierId: sup2, discount: 0, plannedPaid: 0, receive: false, items: [{ productId: low, quantity: line?.packs ?? 1, unitCost: 30, toWarehousePacks: 0 }] });
    check('مسودة من الطلبية اتعملت', r.status === 200 && (await O('GET', `/purchases/${r.data.id}`)).data.status === 'DRAFT', r.data);
    check('المسودة ما غيرتش المخزون', (await P(low)).stockQty === before);
  }

  console.log('\n■ ملخص آخر اليوم');
  {
    // بيع تحت التكلفة من المالك (بصلاحية تعديل السعر)
    const bc = await O('POST', '/sales', { items: [{ productId: clor, quantity: 1, unitPrice: 1 }], payments: [{ paymentMethodId: cash, amount: 1 }] });
    check('المالك باع تحت التكلفة', bc.status === 200, bc.data);
    check('العامل ممنوع من الملخص', (await W('GET', '/reports/daily-summary')).status === 403);
    const d = (await O('GET', '/reports/daily-summary')).data;
    const done = await prisma.sale.findMany({ where: { status: 'COMPLETED' } });
    check('مبيعات الملخص = مجموع الفواتير', near(d.salesTotal, r2(done.reduce((a, s) => a + s.total, 0))), d.salesTotal);
    check('الملخص فيه المرتجعات والإلغاء', d.returns.count >= 1 && d.cancelled.length >= 1, { r: d.returns, c: d.cancelled });
    check('الملخص مسك البيع تحت التكلفة', d.belowCost.some((x: any) => x.name === 'كلور 1 لتر'), d.belowCost);
    check('الدرج = رصيد الخزنة النقدي', near(d.drawer, await cashboxBalance(prisma, cashBox)), d.drawer);
    check('البيع حسب المستخدم فيه الاتنين', d.byUser.length === 2, d.byUser);
    const { dailySummaryTick } = await import('../routes/owner.js');
    await O('PUT', '/settings', { daily_summary_hour: '0' });
    await dailySummaryTick();
    await dailySummaryTick();
    check('إشعار ملخص النهارده اتعمل مرة واحدة بس', (await prisma.notification.count({ where: { type: 'DAILY_SUMMARY' } })) === 1);
    const wn = (await W('GET', '/notifications')).data;
    check('العامل ما يشوفش إشعار الملخص', !JSON.stringify(wn ?? '').includes('ملخص النهارده'));
  }
  await invariants('بعد المميزات الجديدة');

  console.log('\n■ البحث العربي المتسامح');
  const find = async (q: string) => ((await W('GET', '/products?q=' + encodeURIComponent(q))).data ?? []).map((p: any) => p.id);
  check('«لتر كلور» تلاقي «كلور 1 لتر»', (await find('لتر كلور')).includes(clor));
  check('أرقام عربية «بريل ٦٥٠»', (await find('بريل ٦٥٠')).includes(bril));
  check('«اسفنج» تلاقي «إسفنج»', (await find('اسفنج')).includes(sponge));
  check('«مناديل ٥٠٠» تلاقي المناديل بس', JSON.stringify(await find('مناديل ٥٠٠')) === JSON.stringify([tissue]));
  check('بحث بالباركود', (await find('6221031493214')).includes(bril));

  console.log('\n■ الأمان');
  check('من غير دخول ممنوع', (await client()('GET', '/products')).status === 401);
  check('تغيير صلاحيات من العامل ممنوع', (await W('PUT', '/roles/employee/permissions', { permissions: ['products.view_cost'] })).status === 403);

  await invariants('النهاية');
  const allMv = await prisma.stockMovement.count();
  check('في حركات مخزون متسجلة', allMv > 20, allMv);
} catch (e) {
  failures.push('خطأ غير متوقع: ' + (e instanceof Error ? e.stack : String(e)));
  console.error(e);
} finally {
  server?.close();
  await prisma.$disconnect();
}
console.log(failures.length ? `\n✘ النتيجة: ${passed} ناجح، ${failures.length} فاشل\n  - ${failures.join('\n  - ')}` : `\n✔ ${passed} فحص ناجح`);
process.exit(failures.length ? 1 : 0);
