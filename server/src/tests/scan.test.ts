// اختبار المرحلة 3 (ماسح الباركود): ترقية 003، البحث بكل أنواع الباركود، الربط والإضافة حسب الصلاحية،
// منع الباركود المكرر، وعمل الكاشير بالباركود المربوط. قاعدة منفصلة لا تلمس بيانات المحل.
//   npm run test:scan
import path from 'node:path';
import fs from 'node:fs';

const DB = path.resolve('prisma/data/test-scan.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-scan/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-scan/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-scan.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-scan'), { recursive: true, force: true });

const { prisma } = await import('../lib/core.js');
const { initSchemaIfNeeded, seedBase } = await import('../lib/bootstrap.js');
const { runMigrations } = await import('../lib/migrations.js');
const { createBackup } = await import('../lib/backup.js');
const { validCheckDigit, codeVariants, normalizeCode, expandUPCE, compressUPCA } = await import('../lib/barcodes.js');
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

// باركودات حقيقية صحيحة رقم التحقق
const EAN13 = '5901234123457';
const EAN13_B = '6223001234562';
const EAN8 = '96385074';
const UPCA = '036000291452';
const CODE128 = 'NZ-ABC-123';
const UPCE = '01234565'; // يُطبع 8 أرقام، و ZXing يقرؤه موسَّعًا 0012345000065

let server: any;
try {
  console.log('\n■ دوال الباركود');
  check('رقم تحقق EAN-13 صحيح', validCheckDigit(EAN13) === true && validCheckDigit('5901234123458') === false);
  check('رقم تحقق EAN-8 و UPC-A', validCheckDigit(EAN8) === true && validCheckDigit(UPCA) === true);
  check('Code128 ليس له رقم تحقق رقمي', validCheckDigit(CODE128) === null);
  check('UPC-A ↔ EAN-13 بصفر أوله نفس المنتج', codeVariants(UPCA).includes('0' + UPCA) && codeVariants('0' + UPCA).includes(UPCA));
  check('تحويل الأرقام العربية والمسافات', normalizeCode(' ٥٩٠١٢٣٤١٢٣٤٥٧ ') === EAN13);
  check('EAN-13 لا يبدأ بصفر ليس له صيغ أخرى', codeVariants(EAN13).length === 1);
  check('توسيع UPC-E إلى UPC-A حسب GS1', expandUPCE(UPCE) === '012345000065' && expandUPCE('04252614') === '042100005264' && expandUPCE('01234133') === '012300000413' && expandUPCE('01234141') === '012340000011');
  check('ضغط UPC-A إلى UPC-E (العكس)', compressUPCA('012345000065') === UPCE && compressUPCA('042100005264') === '04252614' && compressUPCA(UPCA) === null);
  check('UPC-E ↔ UPC-A ↔ EAN-13 نفس المنتج', ['012345000065', '0012345000065', UPCE].every((v) => codeVariants(UPCE).includes(v)) && codeVariants('0012345000065').includes(UPCE));

  console.log('\n■ ترقية قاعدة قديمة (جدول جديد فقط)');
  await initSchemaIfNeeded(fs.readFileSync(path.resolve('src/tests/fixtures/schema-v1.0.sql'), 'utf8'));
  await prisma.$executeRawUnsafe(
    `INSERT INTO "products" ("id","name","sku","barcode","purchasePrice","avgCost","sellingPrice","stockQty","minStock","isActive","createdAt","updatedAt") VALUES (1,'منتج قديم','P0001','${EAN8}',5,5,9,7,0,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
  );
  const applied = await runMigrations(() => undefined);
  check('تطبيق الترقية 003', applied.includes('003_product_barcodes'), applied);
  const tbl = await prisma.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='product_barcodes'`);
  check('جدول product_barcodes أُنشئ', tbl.length === 1);
  const old = await prisma.product.findUnique({ where: { id: 1 } });
  check('المنتج القديم وباركوده سليمان', old?.barcode === EAN8 && old.stockQty === 7);
  await seedBase();

  server = createApp().listen(0);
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
    return { get: (u: string) => call('GET', u), post: (u: string, b?: unknown) => call('POST', u, b ?? {}), put: (u: string, b: unknown) => call('PUT', u, b), del: (u: string) => call('DELETE', u) };
  }
  const owner = client();
  const emp = client();
  await owner.post('/setup', { shopName: 'اختبار الباركود', ownerName: 'المالك', ownerUsername: 'owner1', ownerPassword: 'owner-pass', employeeName: 'العامل', employeeUsername: 'emp1', employeePassword: 'emp-pass1' });
  await prisma.user.updateMany({ data: { mustChangePassword: false } });
  await owner.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  await emp.post('/auth/login', { username: 'emp1', password: 'emp-pass1' });

  const A = (await owner.post('/products', { name: 'مسحوق أ', barcode: EAN13, purchasePrice: 40, sellingPrice: 60, minStock: 5, openingQty: 20 })).data.id;
  const B = (await owner.post('/products', { name: 'منظف ب (UPC)', barcode: UPCA, purchasePrice: 10, sellingPrice: 15, openingQty: 3, minStock: 5 })).data.id;
  const C = (await owner.post('/products', { name: 'معطر ج بدون باركود', purchasePrice: 20, sellingPrice: 30, openingQty: 0 })).data.id;
  const D = (await owner.post('/products', { name: 'مناديل د (Code128)', barcode: CODE128, purchasePrice: 5, sellingPrice: 8, openingQty: 50 })).data.id;
  const E = (await owner.post('/products', { name: 'صابون هـ (UPC-E)', barcode: UPCE, purchasePrice: 6, sellingPrice: 10, openingQty: 24 })).data.id;

  console.log('\n■ البحث بالمسح');
  const sA = await emp.get(`/products/scan?code=${EAN13}`);
  check('EAN-13: الاسم والسعر والكمية', sA.data.found && sA.data.product.id === A && sA.data.product.sellingPrice === 60 && sA.data.product.stockQty === 20, sA.data);
  check('العامل لا يرى التكلفة في نتيجة المسح', sA.data.product.avgCost === undefined && sA.data.product.purchasePrice === undefined);
  check('العامل لا يستطيع الربط أو الإضافة', sA.data.canLink === false);
  const sOwner = await owner.get(`/products/scan?code=${EAN13}`);
  check('المالك يرى التكلفة', sOwner.data.product.avgCost === 40);
  check('EAN-8 (منتج من النسخة القديمة)', (await emp.get(`/products/scan?code=${EAN8}`)).data.product?.id === 1);
  check('UPC-A بـ 12 رقمًا', (await emp.get(`/products/scan?code=${UPCA}`)).data.product?.id === B);
  check('نفس UPC مقروءًا كـ EAN-13 (بصفر في أوله)', (await emp.get(`/products/scan?code=0${UPCA}`)).data.product?.id === B);
  check('UPC-E كما هو مطبوع (8 أرقام)', (await emp.get(`/products/scan?code=${UPCE}`)).data.product?.id === E);
  check('UPC-E كما يقرؤه ZXing (13 رقمًا موسَّعًا)', (await emp.get('/products/scan?code=0012345000065')).data.product?.id === E);
  check('UPC-E بصيغة UPC-A (12 رقمًا)', (await emp.get('/products/scan?code=012345000065')).data.product?.id === E);
  check('ربط الصيغة الموسعة لـ UPC-E بمنتج آخر مرفوض', (await owner.post(`/products/${C}/barcodes`, { code: '0012345000065' })).status === 409);
  check('Code128 بحروف وشرطات', (await emp.get(`/products/scan?code=${encodeURIComponent(CODE128)}`)).data.product?.id === D);
  check('البحث بالكود الداخلي (SKU)', (await emp.get(`/products/scan?code=${sA.data.product.sku}`)).data.product?.id === A);
  check('أرقام عربية من لوحة مفاتيح عربية', (await emp.get(`/products/scan?code=${encodeURIComponent('٥٩٠١٢٣٤١٢٣٤٥٧')}`)).data.product?.id === A);
  const nf = await emp.get(`/products/scan?code=${EAN13_B}`);
  check('غير مسجل → رسالة بدل خطأ', nf.status === 200 && nf.data.found === false && nf.data.code === EAN13_B && nf.data.checkDigitOk === true);
  check('غير مسجل للعامل: بدون ربط أو إضافة', nf.data.canLink === false && nf.data.canCreate === false);
  const nfo = await owner.get(`/products/scan?code=${EAN13_B}`);
  check('غير مسجل للمالك: ربط وإضافة متاحان', nfo.data.canLink === true && nfo.data.canCreate === true);
  check('قراءة خاطئة: رقم التحقق لا يطابق', (await owner.get('/products/scan?code=5901234123458')).data.checkDigitOk === false);
  check('باركود فارغ مرفوض', (await emp.get('/products/scan?code=')).status === 400);
  check('غير المسجّل دخوله ممنوع', (await fetch(`${base}/products/scan?code=${EAN13}`)).status === 401);

  console.log('\n■ ربط باركود بمنتج موجود');
  check('العامل ممنوع من الربط', (await emp.post(`/products/${C}/barcodes`, { code: EAN13_B })).status === 403);
  const l1 = await owner.post(`/products/${C}/barcodes`, { code: EAN13_B });
  check('منتج بدون باركود: يصبح أساسيًا', l1.status === 200 && l1.data.primary === true, l1.data);
  check('المنتج ج يُقرأ الآن بالمسح', (await emp.get(`/products/scan?code=${EAN13_B}`)).data.product?.id === C);
  const NEWPACK = '6224000000011';
  check('رقم تحقق الكود الجديد صحيح', validCheckDigit(NEWPACK) === true);
  const l2 = await owner.post(`/products/${A}/barcodes`, { code: NEWPACK });
  check('منتج له باركود: يُضاف باركود إضافي (عبوة جديدة)', l2.status === 200 && l2.data.primary === false, l2.data);
  const sNew = await emp.get(`/products/scan?code=${NEWPACK}`);
  check('المسح بالباركود الإضافي يجد نفس المنتج', sNew.data.product?.id === A && sNew.data.matchedBy === 'extra');
  check('المنتج يعرض كل باركوداته', JSON.stringify(sNew.data.product.extraBarcodes) === JSON.stringify([NEWPACK]) && sNew.data.product.barcode === EAN13);
  check('ربط نفس الكود مرة ثانية لا يكرره', (await owner.post(`/products/${A}/barcodes`, { code: NEWPACK })).data.already === true && (await prisma.productBarcode.count()) === 1);
  const taken = await owner.post(`/products/${B}/barcodes`, { code: NEWPACK });
  check('كود مربوط بمنتج آخر مرفوض باسم المنتج', taken.status === 409 && taken.data.code === 'BARCODE_TAKEN' && taken.data.error.includes('مسحوق أ'), taken.data);
  check('ربط باركود أساسي لمنتج آخر مرفوض', (await owner.post(`/products/${B}/barcodes`, { code: EAN13 })).status === 409);
  check('ربط UPC بصيغة EAN-13 لمنتج آخر مرفوض (نفس الكود)', (await owner.post(`/products/${A}/barcodes`, { code: '0' + UPCA })).status === 409);
  check('ربط كود رقم تحققه خطأ مرفوض', (await owner.post(`/products/${A}/barcodes`, { code: '5901234123458' })).status === 400);
  check('إضافة منتج بباركود إضافي مستخدم مرفوضة', (await owner.post('/products', { name: 'مكرر', barcode: NEWPACK, sellingPrice: 5 })).status === 409);
  const bRow = (await owner.get(`/products/${B}`)).data;
  check('تعديل منتج إلى باركود إضافي لمنتج آخر مرفوض', (await owner.put(`/products/${B}`, { ...bRow, barcode: NEWPACK })).status === 409);
  check('تعديل المنتج مع إبقاء باركوده يعمل', (await owner.put(`/products/${B}`, { ...bRow, sellingPrice: 16 })).status === 200);

  console.log('\n■ الكاشير يقرأ الباركود المربوط');
  const pos = await emp.get(`/products/lookup?code=${NEWPACK}`);
  check('قارئ الكاشير يجد المنتج بالباركود الإضافي', pos.status === 200 && pos.data.id === A);
  const cashPM = ((await owner.get('/payment-methods')).data as any[]).find((p) => p.code === 'cash').id;
  const sale = await emp.post('/sales', { items: [{ productId: pos.data.id, quantity: 2 }], payments: [{ paymentMethodId: cashPM, amount: 120 }] });
  check('بيع بالمنتج المقروء والمخزون نقص', sale.status === 200 && (await emp.get(`/products/scan?code=${NEWPACK}`)).data.product.stockQty === 18);

  console.log('\n■ إضافة منتج جديد من الموبايل');
  const FRESH = '6225000000018';
  check('رقم تحقق صحيح', validCheckDigit(FRESH) === true);
  check('العامل ممنوع من إضافة منتج', (await emp.post('/products', { name: 'جديد', barcode: FRESH, sellingPrice: 10 })).status === 403);
  const np = await owner.post('/products', { name: 'شامبو جديد', barcode: FRESH, sellingPrice: 55, purchasePrice: 35, minStock: 2, openingQty: 6 });
  check('المالك يضيف المنتج بالباركود الممسوح', np.status === 200);
  const sFresh = await emp.get(`/products/scan?code=${FRESH}`);
  check('المسح التالي يجده بسعره وكميته', sFresh.data.found && sFresh.data.product.sellingPrice === 55 && sFresh.data.product.stockQty === 6);
  const cash = ((await owner.get('/cashboxes')).data as any[]).reduce((a, b) => a + b.balance, 0);
  check('الكمية الافتتاحية لا تمس الخزنة (فقط بيع 120)', Math.abs(cash - 120) < 0.01, cash);

  console.log('\n■ فك الربط والإبلاغ وسجل العمليات');
  check('العامل ممنوع من فك الربط', (await emp.del(`/products/${A}/barcodes/${NEWPACK}`)).status === 403);
  check('فك ربط الباركود الأساسي غير مسموح من هنا', (await owner.del(`/products/${A}/barcodes/${EAN13}`)).status === 404);
  check('المالك يفك ربط الباركود الإضافي', (await owner.del(`/products/${A}/barcodes/${NEWPACK}`)).status === 200);
  check('بعد فك الربط: غير مسجل', (await emp.get(`/products/scan?code=${NEWPACK}`)).data.found === false);
  const actions = (await prisma.auditLog.findMany({ where: { action: { in: ['LINK_BARCODE', 'UNLINK_BARCODE'] } } })).map((a) => a.action);
  check('الربط وفك الربط مسجلان في سجل العمليات', actions.filter((a) => a === 'LINK_BARCODE').length === 2 && actions.includes('UNLINK_BARCODE'), actions);
  const UNKNOWN = '6226000000015';
  const rep1 = await emp.post('/products/scan/report', { code: UNKNOWN });
  const rep2 = await emp.post('/products/scan/report', { code: UNKNOWN });
  const notes = await prisma.notification.findMany({ where: { type: 'UNKNOWN_BARCODE' } });
  check('العامل يبلّغ صاحب المحل بباركود غير مسجل', rep1.status === 200 && notes.length === 1 && notes[0].audience === 'owner' && notes[0].message.includes(UNKNOWN));
  check('الإبلاغ المكرر لا يكرر التنبيه', rep2.data.duplicate === true);
  check('الإبلاغ عن باركود مسجل لا ينشئ تنبيهًا', (await emp.post('/products/scan/report', { code: EAN13 })).data.exists === true);

  console.log('\n■ النسخ الاحتياطي');
  await owner.post(`/products/${A}/barcodes`, { code: NEWPACK });
  const bk = await createBackup('manual');
  const json = JSON.parse(fs.readFileSync(path.join(process.env.BACKUP_DIR!, bk.fileName), 'utf8'));
  check('الباركودات الإضافية داخل النسخة الاحتياطية', json.data.productBarcode?.length === 1 && json.data.productBarcode[0].code === NEWPACK, Object.keys(json.data));
} catch (e) {
  failures.push('استثناء غير متوقع');
  console.error(e);
} finally {
  server?.close();
  await prisma.$disconnect();
}

console.log(`\n${failures.length ? '✘' : '✔'} ${passed} فحص ناجح${failures.length ? ` — ${failures.length} فشل:\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
