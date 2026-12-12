// اختبار المرحلة 2 (لوحة الموبايل): الأرقام حقيقية ومطابقة للتقارير، والعامل لا يرى بيانات المالك،
// والملفات اللازمة لتثبيت التطبيق (PWA) تُقدَّم بالشكل الصحيح. قاعدة منفصلة لا تلمس بيانات المحل.
//   npm run test:mobile   (يحتاج بناء الواجهة أولًا لفحوص PWA: npm --prefix client run build)
import path from 'node:path';
import fs from 'node:fs';

const DB = path.resolve('prisma/data/test-mobile.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-mobile/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-mobile/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-mobile.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-mobile'), { recursive: true, force: true });

const { prisma } = await import('../lib/core.js');
const { initSchemaIfNeeded, seedBase } = await import('../lib/bootstrap.js');
const { runMigrations } = await import('../lib/migrations.js');
const { createApp } = await import('../app.js');
const { execSync } = await import('node:child_process');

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
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

let server: any;
try {
  // قاعدة جديدة بنفس مخطط البرنامج المثبَّت
  const sql = execSync('npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script', { encoding: 'utf8' });
  await initSchemaIfNeeded(sql);
  await runMigrations(() => undefined);
  await seedBase();
  const dist = path.resolve('../client/dist');
  server = createApp({ clientDist: dist }).listen(0);
  const port = (server.address() as any).port;
  const root = `http://127.0.0.1:${port}`;
  const base = `${root}/api`;

  function client(ua = ANDROID) {
    let cookie = '';
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': ua, cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const text = await r.text();
      let data: any = {};
      try {
        data = JSON.parse(text);
      } catch {
        /* ليس JSON */
      }
      return { status: r.status, data, text };
    };
    return { get: (u: string) => call('GET', u), post: (u: string, b?: unknown) => call('POST', u, b ?? {}), put: (u: string, b: unknown) => call('PUT', u, b) };
  }

  const owner = client();
  const emp = client();
  await owner.post('/setup', { shopName: 'محل الموبايل', ownerName: 'المالك', ownerUsername: 'owner1', ownerPassword: 'owner-pass', employeeName: 'العامل', employeeUsername: 'emp1', employeePassword: 'emp-pass1' });
  await prisma.user.updateMany({ data: { mustChangePassword: false } });
  check('دخول المالك من الموبايل', (await owner.post('/auth/login', { username: 'owner1', password: 'owner-pass', remember: true })).status === 200);
  check('دخول العامل من الموبايل', (await emp.post('/auth/login', { username: 'emp1', password: 'emp-pass1' })).status === 200);

  console.log('\n■ تجهيز يوم عمل حقيقي');
  const cashPM = ((await owner.get('/payment-methods')).data as any[]).find((p) => p.code === 'cash').id;
  const A = (await owner.post('/products', { name: 'مسحوق موبايل', barcode: '6221111111111', purchasePrice: 10, sellingPrice: 25, minStock: 5, openingQty: 100 })).data.id;
  const B = (await owner.post('/products', { name: 'صابون قارب على النفاد', purchasePrice: 4, sellingPrice: 8, minStock: 5, openingQty: 3 })).data.id;
  const C = (await owner.post('/products', { name: 'معطر نفد', purchasePrice: 4, sellingPrice: 9, minStock: 2, openingQty: 0 })).data.id;
  const s1 = await emp.post('/sales', { items: [{ productId: A, quantity: 4 }], payments: [{ paymentMethodId: cashPM, amount: 100 }] });
  const s2 = await owner.post('/sales', { items: [{ productId: A, quantity: 2 }], payments: [{ paymentMethodId: cashPM, amount: 50 }] });
  check('فاتورتان (العامل 100 والمالك 50)', s1.status === 200 && s2.status === 200, [s1.data, s2.data]);
  const s2d = (await owner.get(`/sales/${s2.data.id}`)).data;
  const ret = await owner.post(`/sales/${s2.data.id}/returns`, { items: [{ saleItemId: s2d.items[0].id, quantity: 1 }], reason: 'عبوة مفتوحة', refundMethod: 'CASH' });
  check('مرتجع قطعة واحدة (25)', ret.status === 200 && near(ret.data.totalRefund, 25), ret.data);
  const cats = (await owner.get('/expense-categories')).data as any[];
  await owner.post('/expenses', { categoryId: cats[0].id, amount: 15, description: 'كهرباء', paymentMethodId: cashPM });

  console.log('\n■ لوحة المالك: أرقام حقيقية');
  const o = await owner.get('/mobile/overview');
  check('لوحة المالك تعمل', o.status === 200 && o.data.limited === false, o.data);
  const t = o.data.today;
  check('مبيعات اليوم 150 من فاتورتين', near(t.salesTotal, 150) && t.salesCount === 2, t);
  check('صافي المبيعات بعد المرتجع 125', near(t.netSales, 125), t.netSales);
  check('تكلفة البضاعة بتكلفة وقت البيع (5 قطع × 10 = 50)', near(t.cogs, 50), t.cogs);
  check('مجمل الربح 75', near(t.grossProfit, 75), t.grossProfit);
  check('المصروفات 15', near(t.expenses, 15), t.expenses);
  check('صافي الربح الفعلي 60', near(t.netProfit, 60), t.netProfit);
  check('المرتجعات 25', near(t.returnsRefund, 25), t.returnsRefund);
  check('الشهر يشمل اليوم', o.data.month.salesTotal >= 150 && o.data.month.netProfit >= 60 - 0.01);
  const boxes = (await owner.get('/cashboxes')).data as any[];
  const boxesTotal = boxes.filter((b) => b.isActive !== false).reduce((a, b) => a + b.balance, 0);
  check('رصيد الخزنة = أرصدة الخزائن في البرنامج', near(o.data.cash.total, boxesTotal), [o.data.cash, boxesTotal]);
  check('الخزنة = 150 − 25 − 15 = 110', near(o.data.cash.total, 110), o.data.cash.total);
  const top = o.data.topProducts[0];
  check('الأكثر مبيعًا: المسحوق 5 قطع بعد المرتجع', top?.productId === A && near(top.qty, 5) && near(top.revenue, 125) && near(top.profit, 75), top);
  const lowIds = o.data.lowStock.rows.map((r: any) => r.id);
  check('النواقص تشمل المنتجين الناقصين فقط', o.data.lowStock.count === 2 && lowIds.includes(B) && lowIds.includes(C) && !lowIds.includes(A), o.data.lowStock);
  check('المنتج النافد مميز ويأتي أولًا', o.data.lowStock.rows[0].id === C && o.data.lowStock.rows[0].out === true);
  check('قائمة المرتجعات', o.data.returns.count === 1 && near(o.data.returns.total, 25) && o.data.returns.rows[0].invoiceNumber === s2d.invoiceNumber && o.data.returns.rows[0].reason === 'عبوة مفتوحة');
  const empRow = o.data.employees.find((e: any) => e.name === 'العامل');
  check('أداء العامل: فاتورة واحدة 100', empRow?.salesCount === 1 && near(empRow.salesTotal, 100), empRow);
  check('الرسم البياني لليوم يعرض آخر 7 أيام', o.data.chart.length === 7 && near(o.data.chart.at(-1).netSales, 125), o.data.chart);

  const sum = await owner.get('/reports/summary');
  check('أرقام الموبايل مطابقة تمامًا لتقرير البرنامج', ['salesTotal', 'netSales', 'cogs', 'grossProfit', 'expenses', 'netProfit', 'returnsRefund', 'salesCount'].every((k) => near(sum.data[k], t[k])), { sum: sum.data, t });

  const y = new Date(Date.now() - 86400000);
  const yd = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  const yo = await owner.get(`/mobile/overview?from=${yd}&to=${yd}`);
  check('فترة أمس: لا مبيعات (لا أرقام وهمية)', yo.data.range.salesCount === 0 && yo.data.range.salesTotal === 0 && yo.data.topProducts.length === 0);
  const yr = await owner.get(`/mobile/overview?from=${new Date().getFullYear() - 1}-01-01&to=${yd}`);
  check('فترة طويلة تُجمَّع شهريًا', yr.status === 200 && yr.data.chartGroup === 'month' && yr.data.chart.length <= 24, [yr.data.chartGroup, yr.data.chart?.length]);

  console.log('\n■ العامل: بياناته فقط');
  const e = await emp.get('/mobile/overview');
  check('لوحة العامل محدودة', e.status === 200 && e.data.limited === true);
  check('العامل يرى مبيعاته هو فقط (100 وليس 150)', near(e.data.today.salesTotal, 100) && e.data.today.salesCount === 1, e.data.today);
  const leaked = ['grossProfit', 'netProfit', 'cogs', 'cash', 'expenses', 'employees', 'avgCost', 'purchasePrice'].filter((k) => e.text.includes(`"${k}"`));
  check('لا أرباح ولا خزنة ولا مصروفات ولا بيانات زملاء في رد العامل', leaked.length === 0, leaked);
  check('العامل يرى النواقص', e.data.lowStock.count === 2);
  check('العامل ممنوع من سجل النشاط', (await emp.get('/mobile/activity')).status === 403);
  check('العامل ممنوع من تقرير المصروفات', (await emp.get('/reports/expenses')).status === 403);

  console.log('\n■ صلاحية التقارير بدون الأرباح');
  const perms = ((await owner.get('/roles/permissions')).data as any[]).filter((p) => p.employee).map((p) => p.key);
  await owner.put('/roles/employee/permissions', { keys: [...perms, 'reports.financial'] });
  const e2 = await emp.get('/mobile/overview');
  check('العامل بصلاحية التقارير يرى الملخص', e2.data.limited === false && near(e2.data.today.salesTotal, 150));
  check('لكن بدون أي رقم ربح أو تكلفة', !/"(grossProfit|netProfit|cogs|grossMargin|profit)"/.test(e2.text), e2.text.match(/"(grossProfit|netProfit|cogs|grossMargin|profit)"/)?.[0]);
  check('وبدون الخزنة (يلزم صلاحية عرض الخزينة)', e2.data.cash === null);
  await owner.put('/roles/employee/permissions', { keys: perms });
  check('سحب الصلاحية يعيد اللوحة المحدودة فورًا', (await emp.get('/mobile/overview')).data.limited === true);

  console.log('\n■ سجل النشاط');
  const act = await owner.get('/mobile/activity');
  check('سجل النشاط للمالك', act.status === 200 && Array.isArray(act.data) && act.data.length > 5);
  const saleAct = act.data.find((r: any) => r.entityType === 'sale' && r.userName === 'العامل');
  check('بيع العامل ظاهر باسمه ومن أي جهاز', !!saleAct && /Android/.test(saleAct.device ?? ''), saleAct);
  const onlyEmp = await owner.get(`/mobile/activity?userId=${empRow.userId}`);
  check('تصفية السجل بالمستخدم', onlyEmp.data.length > 0 && onlyEmp.data.every((r: any) => r.userName === 'العامل'));

  console.log('\n■ تثبيت التطبيق (PWA)');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    check('الواجهة مبنية (client/dist) — شغّل npm --prefix client run build', false);
  } else {
    const man = await fetch(`${root}/manifest.webmanifest`);
    const mj = await man.json();
    check('ملف manifest بنوع صحيح', /application\/manifest\+json/.test(man.headers.get('content-type') ?? ''));
    check('manifest: عربي RTL ويفتح على /m بملء الشاشة', mj.lang === 'ar' && mj.dir === 'rtl' && mj.start_url === '/m' && mj.display === 'standalone');
    const icons = await Promise.all(mj.icons.map((i: any) => fetch(root + i.src).then((r) => r.status === 200 && r.headers.get('content-type') === 'image/png')));
    check('أيقونات 192 و512 و maskable موجودة', icons.every(Boolean) && mj.icons.some((i: any) => i.purpose === 'maskable') && mj.icons.some((i: any) => i.sizes === '512x512'));
    const sw = await fetch(`${root}/sw.js`);
    const swText = await sw.text();
    check('عامل الخدمة يُفحص دائمًا (بدون تخزين قديم)', sw.status === 200 && (sw.headers.get('cache-control') ?? '').includes('no-cache'));
    check('عامل الخدمة لا يخزّن بيانات الـ API أبدًا', swText.includes("startsWith('/api/')) return"));
    const page = await fetch(`${root}/m`);
    const html = await page.text();
    check('/m يفتح التطبيق مع رابط manifest وأيقونة iPhone', page.status === 200 && html.includes('rel="manifest"') && html.includes('apple-touch-icon'));
    const asset = html.match(/\/assets\/[^"]+\.js/)?.[0];
    const a = asset ? await fetch(root + asset) : null;
    check('ملفات البناء تُخزَّن طويلًا (تفتح بسرعة)', !!a && (a.headers.get('cache-control') ?? '').includes('immutable'));
  }
} catch (e) {
  failures.push('استثناء غير متوقع');
  console.error(e);
} finally {
  server?.close();
  await prisma.$disconnect();
}

console.log(`\n${failures.length ? '✘' : '✔'} ${passed} فحص ناجح${failures.length ? ` — ${failures.length} فشل:\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
