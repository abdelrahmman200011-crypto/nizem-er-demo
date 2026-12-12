// اختبار قبول كامل (القسم 10): دورة شراء → بيع → آجل → تحصيل → مصروف → مرتجع → إلغاء → إغلاق يوم
// يعمل على قاعدة بيانات اختبار منفصلة ولا يلمس بيانات المحل.
//   npm run test:cycle
import { execSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

process.env.DATABASE_URL = 'file:./data/test-cycle.db';
process.env.TZ = 'Africa/Cairo';
process.env.BACKUP_DIR = './data/test-backups';
process.env.JWT_SECRET = 'test-secret';
fs.rmSync(path.resolve('prisma/data/test-cycle.db'), { force: true });
fs.rmSync(path.resolve('data/test-backups'), { recursive: true, force: true });
execSync('npx prisma db push --skip-generate', { stdio: 'ignore', env: process.env });
execSync('npx tsx src/seed.ts', { stdio: 'ignore', env: { ...process.env } });

const { prisma } = await import('../lib/core.js');
const { createApp } = await import('../app.js');
const bcrypt = (await import('bcryptjs')).default;

// كلمات مرور معروفة للاختبار فقط
await prisma.user.update({ where: { username: 'owner' }, data: { passwordHash: await bcrypt.hash('owner-test-pw', 4), mustChangePassword: false } });
await prisma.user.update({ where: { username: 'cashier' }, data: { passwordHash: await bcrypt.hash('cashier-test-pw', 4), mustChangePassword: true } });

const server = createApp().listen(0);
const port = (server.address() as any).port;
const base = `http://127.0.0.1:${port}/api`;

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
const near = (a: number, b: number) => Math.abs(a - b) < 0.011;

function client() {
  let cookie = '';
  const call = async (method: string, url: string, body?: unknown) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data: data as any };
  };
  return { get: (u: string) => call('GET', u), post: (u: string, b?: unknown) => call('POST', u, b ?? {}), put: (u: string, b: unknown) => call('PUT', u, b) };
}

const owner = client();
const emp = client();
const anon = client();

try {
  console.log('\n■ الدخول والصلاحيات');
  check('رفض الوصول بدون تسجيل دخول', (await anon.get('/products')).status === 401);
  check('رفض كلمة مرور خاطئة', (await owner.post('/auth/login', { username: 'owner', password: 'x' })).status === 401);
  check('دخول المالك', (await owner.post('/auth/login', { username: 'owner', password: 'owner-test-pw' })).status === 200);
  // المحل ده: الخصم لازم يرجع للمالك، فالعامل مش بياخدها افتراضيًا — هنا بندّيها له عشان نختبر حد الخصم
  {
    const dp = await prisma.permission.findUniqueOrThrow({ where: { key: 'sales.discount' } });
    const er = await prisma.role.findUniqueOrThrow({ where: { name: 'employee' } });
    await prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: er.id, permissionId: dp.id } }, create: { roleId: er.id, permissionId: dp.id }, update: {} });
    // والمرتجع: الاختبار ده بيتأكد إن العامل من غير صلاحية المرتجع بيترفض
    const rp = await prisma.permission.findUniqueOrThrow({ where: { key: 'sales.return' } });
    await prisma.rolePermission.deleteMany({ where: { roleId: er.id, permissionId: rp.id } });
  }
  check('دخول العامل', (await emp.post('/auth/login', { username: 'cashier', password: 'cashier-test-pw' })).status === 200);
  check('العامل ممنوع من العمل قبل تغيير كلمة المرور الأولى', (await emp.get('/products')).status === 403);
  check('تغيير كلمة مرور العامل', (await emp.post('/auth/change-password', { currentPassword: 'cashier-test-pw', newPassword: 'cashier-new-pw' })).status === 200);
  check('العامل ممنوع من التقارير المالية', (await emp.get('/reports/summary')).status === 403);
  check('العامل ممنوع من إدارة المستخدمين', (await emp.get('/users')).status === 403);
  check('العامل ممنوع من المشتريات', (await emp.get('/purchases')).status === 403);
  check('العامل ممنوع من المصروفات', (await emp.post('/expenses', {})).status === 403);
  const empDash = await emp.get('/dashboard');
  check('لوحة العامل محدودة بلا أرباح', empDash.status === 200 && empDash.data.limited === true && empDash.data.today.grossProfit === undefined);

  const pms = (await owner.get('/payment-methods')).data as any[];
  const cashPM = pms.find((p) => p.code === 'cash').id;
  const boxes = (await owner.get('/cashboxes')).data as any[];
  const cashBox = boxes.find((b) => b.isCash).id;
  const cashBal = async () => ((await owner.get('/cashboxes')).data as any[]).find((b) => b.id === cashBox).balance;

  console.log('\n■ المنتجات والباركود');
  const pA = await owner.post('/products', { name: 'مسحوق اختبار', barcode: 'A-111', purchasePrice: 50, sellingPrice: 75, minStock: 5 });
  check('تسجيل منتج جديد (UC-01)', pA.status === 200, pA.data);
  const A = pA.data.id;
  check('العثور على المنتج بالباركود', (await emp.get('/products/lookup?code=A-111')).data.id === A);
  const nf = await emp.get('/products/lookup?code=999999');
  check('باركود غير مسجل → رسالة واضحة', nf.status === 404 && /غير مسجل/.test(nf.data.error), nf.data);
  const empProd = (await emp.get('/products?q=اختبار')).data[0];
  check('العامل لا يرى تكلفة الشراء', empProd.purchasePrice === undefined && empProd.avgCost === undefined);

  console.log('\n■ المشتريات والاستلام (UC-02)');
  await owner.post('/cash/movements', { type: 'DEPOSIT', cashboxId: cashBox, amount: 1000, note: 'رأس مال' });
  check('إيداع رأس المال', near(await cashBal(), 1000));
  const sup = (await owner.post('/suppliers', { name: 'مورد اختبار' })).data.id;
  const p1 = await owner.post('/purchases', { supplierId: sup, invoiceNumber: 'S-1', items: [{ productId: A, quantity: 10, unitCost: 50 }], plannedPaid: 300, paymentMethodId: cashPM, receive: true });
  check('فاتورة شراء مستلمة', p1.status === 200, p1.data);
  let prod = (await owner.get(`/products/${A}`)).data;
  check('زيادة المخزون بعد الاستلام = 10', near(prod.stockQty, 10));
  check('دفع 300 من الخزينة', near(await cashBal(), 700));
  let supBal = (await owner.get(`/suppliers/${sup}/statement`)).data.balance;
  check('مستحقات المورد = 200', near(supBal, 200));

  const p2 = await owner.post('/purchases', { supplierId: sup, items: [{ productId: A, quantity: 10, unitCost: 60 }], receive: false });
  prod = (await owner.get(`/products/${A}`)).data;
  check('المسودة لا تزيد المخزون قبل تأكيد الاستلام', near(prod.stockQty, 10));
  await owner.post(`/purchases/${p2.data.id}/receive`, { paid: 0 });
  prod = (await owner.get(`/products/${A}`)).data;
  check('بعد الاستلام: المخزون 20', near(prod.stockQty, 20));
  check('متوسط التكلفة المرجح = 55', near(prod.avgCost, 55), prod.avgCost);
  supBal = (await owner.get(`/suppliers/${sup}/statement`)).data.balance;
  check('مستحقات المورد = 800', near(supBal, 800));

  console.log('\n■ المبيعات (UC-03)');
  const s1 = await emp.post('/sales', { items: [{ productId: A, quantity: 1 }], payments: [{ paymentMethodId: cashPM, amount: 75 }] });
  check('العامل ينفذ بيعًا نقديًا', s1.status === 200, s1.data);
  prod = (await owner.get(`/products/${A}`)).data;
  check('خصم الكمية مرة واحدة (19)', near(prod.stockQty, 19));
  check('الخزينة +75', near(await cashBal(), 775));
  const s1d = (await owner.get(`/sales/${s1.data.id}`)).data;
  check('تكلفة وقت البيع محفوظة = 55', near(s1d.items[0].costSnapshot, 55));
  check('ربح الفاتورة = 20', near(s1d.profit, 20));

  const over = await emp.post('/sales', { items: [{ productId: A, quantity: 100 }], payments: [{ paymentMethodId: cashPM, amount: 7500 }] });
  check('منع بيع كمية أكبر من المتاح', over.status === 409 && over.data.code === 'INSUFFICIENT_STOCK', over.data);
  const over2 = await emp.post('/sales', { items: [{ productId: A, quantity: 100 }], payments: [], allowNegative: true });
  check('العامل لا يملك صلاحية البيع بالسالب', over2.status === 403);
  prod = (await owner.get(`/products/${A}`)).data;
  check('العملية المرفوضة لم تغيّر المخزون', near(prod.stockQty, 19));

  const bigDisc = await emp.post('/sales', { items: [{ productId: A, quantity: 1 }], discount: 10, payments: [{ paymentMethodId: cashPM, amount: 65 }] });
  check('منع خصم يتجاوز حد العامل (5%)', bigDisc.status === 403 && bigDisc.data.code === 'DISCOUNT_LIMIT', bigDisc.data);
  const s2 = await emp.post('/sales', { items: [{ productId: A, quantity: 2 }], discount: 7, payments: [{ paymentMethodId: cashPM, amount: 143 }] });
  check('خصم داخل الحد مقبول', s2.status === 200, s2.data);
  check('الخزينة = 918', near(await cashBal(), 918));
  const priceEdit = await emp.post('/sales', { items: [{ productId: A, quantity: 1, unitPrice: 10 }], payments: [{ paymentMethodId: cashPM, amount: 10 }] });
  check('العامل لا يعدّل سعر البيع', priceEdit.status === 403);

  console.log('\n■ البيع الآجل والتحصيل (UC-04 / UC-05)');
  const cust = (await owner.post('/customers', { name: 'عميل اختبار', creditEnabled: true, creditLimit: 1000 })).data.id;
  const noCust = await owner.post('/sales', { items: [{ productId: A, quantity: 1 }], payments: [] });
  check('الآجل بدون عميل مرفوض', noCust.status === 400);
  const empCredit = await emp.post('/sales', { customerId: cust, items: [{ productId: A, quantity: 1 }], payments: [] });
  check('العامل بدون صلاحية آجل مرفوض', empCredit.status === 403);
  const s3 = await owner.post('/sales', { customerId: cust, items: [{ productId: A, quantity: 2 }], payments: [{ paymentMethodId: cashPM, amount: 50 }] });
  check('بيع بدفع جزئي لعميل', s3.status === 200, s3.data);
  let cb = (await owner.get(`/customers/${cust}/statement`)).data.balance;
  check('مديونية العميل = 100', near(cb, 100));
  check('الخزينة زادت بالمدفوع فقط (968)', near(await cashBal(), 968));
  const overCollect = await owner.post(`/customers/${cust}/payments`, { amount: 500, paymentMethodId: cashPM });
  check('رفض تحصيل أكبر من المديونية', overCollect.status === 400);
  await owner.post(`/customers/${cust}/payments`, { amount: 40, paymentMethodId: cashPM });
  cb = (await owner.get(`/customers/${cust}/statement`)).data.balance;
  check('تحصيل جزئي: المديونية = 60', near(cb, 60));
  check('الخزينة = 1008', near(await cashBal(), 1008));

  console.log('\n■ تعديل سعر الشراء لا يغيّر الفواتير القديمة');
  await owner.put(`/products/${A}`, { name: 'مسحوق اختبار', barcode: 'A-111', purchasePrice: 70, sellingPrice: 75, minStock: 5, isActive: true });
  const s1after = (await owner.get(`/sales/${s1.data.id}`)).data;
  check('تكلفة الفاتورة القديمة ما زالت 55', near(s1after.items[0].costSnapshot, 55));
  prod = (await owner.get(`/products/${A}`)).data;
  check('متوسط تكلفة البضاعة الموجودة لم يتغير', near(prod.avgCost, 55));

  console.log('\n■ المصروفات (UC-06)');
  const cats = (await owner.get('/expense-categories')).data as any[];
  await owner.post('/expenses', { categoryId: cats[0].id, amount: 30, description: 'نظافة المحل', paymentMethodId: cashPM });
  check('المصروف خُصم من الخزينة (978)', near(await cashBal(), 978));

  console.log('\n■ المرتجعات');
  const s2d = (await owner.get(`/sales/${s2.data.id}`)).data;
  check('العامل بدون صلاحية مرتجع مرفوض', (await emp.post(`/sales/${s2.data.id}/returns`, { items: [{ saleItemId: s2d.items[0].id, quantity: 1 }], reason: 'تالف', refundMethod: 'CASH' })).status === 403);
  const ret = await owner.post(`/sales/${s2.data.id}/returns`, { items: [{ saleItemId: s2d.items[0].id, quantity: 1 }], reason: 'عبوة تالفة', refundMethod: 'CASH' });
  check('مرتجع بقيمة صافي سعر البيع بعد الخصم (71.5)', ret.status === 200 && near(ret.data.totalRefund, 71.5), ret.data);
  check('الخزينة = 906.5', near(await cashBal(), 906.5));
  const retOver = await owner.post(`/sales/${s2.data.id}/returns`, { items: [{ saleItemId: s2d.items[0].id, quantity: 5 }], reason: 'اختبار', refundMethod: 'CASH' });
  check('منع إرجاع أكثر من المباع', retOver.status === 400);

  console.log('\n■ إلغاء فاتورة بموافقة المالك');
  const req1 = await emp.post(`/sales/${s1.data.id}/cancel`, { reason: 'خطأ في الإدخال' });
  check('العامل يرسل طلب إلغاء', req1.data.status === 'PENDING_APPROVAL', req1.data);
  check('الفاتورة لم تُلغَ قبل الموافقة', (await owner.get(`/sales/${s1.data.id}`)).data.status === 'COMPLETED');
  const appr = ((await owner.get('/approvals?status=PENDING')).data as any[])[0];
  check('طلب الموافقة ظاهر للمالك', !!appr);
  await owner.post(`/approvals/${appr.id}/approve`, {});
  check('الفاتورة أُلغيت', (await owner.get(`/sales/${s1.data.id}`)).data.status === 'CANCELLED');
  prod = (await owner.get(`/products/${A}`)).data;
  check('الإلغاء أعاد الكمية للمخزن (17)', near(prod.stockQty, 17));
  check('الإلغاء عكس المبلغ في الخزينة (831.5)', near(await cashBal(), 831.5));
  check('لا يمكن إلغاء فاتورة مرتين', (await owner.post(`/sales/${s1.data.id}/cancel`, { reason: 'مرة أخرى' })).status === 400);

  console.log('\n■ انقطاع الإنترنت وإعادة الإرسال');
  const ref = 'client-ref-test-1';
  const d1 = await emp.post('/sales', { clientRef: ref, items: [{ productId: A, quantity: 1 }], payments: [{ paymentMethodId: cashPM, amount: 75 }] });
  const d2 = await emp.post('/sales', { clientRef: ref, items: [{ productId: A, quantity: 1 }], payments: [{ paymentMethodId: cashPM, amount: 75 }] });
  check('إعادة إرسال نفس الفاتورة لا تكررها', d1.data.id === d2.data.id && d2.data.duplicate === true);
  prod = (await owner.get(`/products/${A}`)).data;
  check('المخزون خُصم مرة واحدة (16)', near(prod.stockQty, 16));

  console.log('\n■ تنبيه حد إعادة الطلب (UC-07)');
  const pB = (await owner.post('/products', { name: 'منتج قليل', purchasePrice: 10, sellingPrice: 15, minStock: 3, openingQty: 4 })).data.id;
  check('الرصيد الافتتاحي لا يمس الخزينة', near(await cashBal(), 906.5));
  await emp.post('/sales', { items: [{ productId: pB, quantity: 1 }], payments: [{ paymentMethodId: cashPM, amount: 15 }] });
  const notes = (await owner.get('/notifications')).data;
  check('إنشاء تنبيه عند الوصول للحد الأدنى', notes.rows.some((n: any) => n.type === 'LOW_STOCK' && n.entityId === pB));

  console.log('\n■ الأرباح والتقارير');
  const sum = (await owner.get('/reports/summary')).data;
  check('صافي المبيعات = 311.5', near(sum.netSales, 311.5), sum.netSales);
  check('تكلفة المبيعات = 230', near(sum.cogs, 230), sum.cogs);
  check('مجمل الربح = 81.5', near(sum.grossProfit, 81.5), sum.grossProfit);
  check('المصروفات = 30', near(sum.expenses, 30));
  check('صافي الربح = 51.5', near(sum.netProfit, 51.5), sum.netProfit);
  check('تحصيل الدين لم يُحسب ربحًا (الربح لا يشمل الـ40)', near(sum.netProfit, 51.5));
  const dash = (await owner.get('/dashboard')).data;
  check('قيمة المخزون بالتكلفة = 910', near(dash.inventoryValue, 16 * 55 + 3 * 10), dash.inventoryValue);
  check('ديون العملاء في اللوحة = 60', near(dash.customerDebts, 60));
  check('مستحقات الموردين في اللوحة = 800', near(dash.supplierDues, 800));

  console.log('\n■ إغلاق اليوم (UC-08)');
  const prev = (await owner.get(`/cash/closing/preview?cashboxId=${cashBox}`)).data;
  check('الرصيد المتوقع = 921.5', near(prev.expected, 921.5), prev.expected);
  check('إغلاق بفرق بدون سبب مرفوض', (await owner.post('/cash/closing', { cashboxId: cashBox, actualAmount: 916.5 })).status === 400);
  const close = await owner.post('/cash/closing', { cashboxId: cashBox, actualAmount: 916.5, reason: 'عجز في الفكة' });
  check('تسجيل العجز -5', close.status === 200 && near(close.data.difference, -5), close.data);
  check('رصيد النظام يطابق النقدية الفعلية', near(await cashBal(), 916.5));
  check('العامل لا يغلق اليوم', (await emp.post('/cash/closing', { cashboxId: cashBox, actualAmount: 0 })).status === 403);

  console.log('\n■ سداد المورد ومرتجع المشتريات');
  check('سداد أكبر من المستحق مرفوض', (await owner.post(`/suppliers/${sup}/payments`, { amount: 5000, paymentMethodId: cashPM })).status === 400);
  await owner.post(`/suppliers/${sup}/payments`, { amount: 200, paymentMethodId: cashPM });
  supBal = (await owner.get(`/suppliers/${sup}/statement`)).data.balance;
  check('مستحقات المورد = 600', near(supBal, 600));
  check('الخزينة = 716.5', near(await cashBal(), 716.5));
  const p2d = (await owner.get(`/purchases/${p2.data.id}`)).data;
  await owner.post(`/purchases/${p2.data.id}/returns`, { items: [{ purchaseItemId: p2d.items[0].id, quantity: 1 }], reason: 'عبوة مكسورة', refundMethod: 'CREDIT' });
  supBal = (await owner.get(`/suppliers/${sup}/statement`)).data.balance;
  check('مرتجع المشتريات خفّض المستحق (540)', near(supBal, 540));
  prod = (await owner.get(`/products/${A}`)).data;
  check('المخزون بعد مرتجع المشتريات = 15', near(prod.stockQty, 15));
  check('متوسط التكلفة بعد المرتجع ≈ 54.67', near(prod.avgCost, (16 * 55 - 60) / 15), prod.avgCost);
  const cmp = (await owner.get('/suppliers-prices/comparison')).data;
  check('سجل أسعار المورد للمقارنة', cmp.rows.some((r: any) => r.productId === A));

  console.log('\n■ سلامة البيانات');
  const products = await prisma.product.findMany();
  let ledgerOk = true;
  for (const p of products) {
    const s = await prisma.stockMovement.aggregate({ where: { productId: p.id }, _sum: { quantity: true } });
    if (Math.abs((s._sum.quantity ?? 0) - p.stockQty) > 0.001) ledgerOk = false;
  }
  check('رصيد كل منتج = مجموع حركات المخزون', ledgerOk);
  const audits = await prisma.auditLog.count({ where: { userId: { not: null } } });
  check('كل العمليات مسجلة باسم المستخدم في سجل العمليات', audits > 20, audits);

  console.log('\n■ النسخ الاحتياطي والاستعادة');
  const bk = await owner.post('/backups');
  check('إنشاء نسخة احتياطية', bk.status === 200, bk.data);
  const salesBefore = await prisma.sale.count();
  await emp.post('/sales', { items: [{ productId: A, quantity: 1 }], payments: [{ paymentMethodId: cashPM, amount: 75 }] });
  const rs = await owner.post('/backups/restore', { fileName: bk.data.fileName, confirm: 'RESTORE' });
  check('استعادة النسخة', rs.status === 200, rs.data);
  check('البيانات عادت لحالة النسخة', (await prisma.sale.count()) === salesBefore && near(await cashBal(), 716.5));
} catch (e) {
  failures.push('exception');
  console.error(e);
} finally {
  server.close();
  await prisma.$disconnect();
  console.log(`\n${failures.length ? '✘' : '✔'} النتيجة: ${passed} ناجح، ${failures.length} فاشل`);
  if (failures.length) console.log('الفاشل:', failures.join(' | '));
  process.exit(failures.length ? 1 : 0);
}
