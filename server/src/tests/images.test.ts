// اختبار: ترقية قاعدة بيانات v1.0 الموجودة + صور المنتجات + ألوان التصنيفات + سلامة البيع.
// يعمل على قاعدة ومجلد صور منفصلين ولا يلمس بيانات المحل.
//   npm run test:images
import path from 'node:path';
import fs from 'node:fs';

const DB = path.resolve('prisma/data/test-images.db');
const IMG = path.resolve('data/test-images/product-images');
const BK = path.resolve('data/test-images/backups');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = IMG;
process.env.BACKUP_DIR = BK;
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const p of [DB, `${DB}.before-001_category_color_product_image.bak`]) fs.rmSync(p, { force: true });
fs.rmSync(path.resolve('data/test-images'), { recursive: true, force: true });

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

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(40, 2)]);

let server: any;
try {
  console.log('\n■ ترقية قاعدة بيانات من الإصدار 1.0 (بدون فقد بيانات)');
  await initSchemaIfNeeded(fs.readFileSync(path.resolve('src/tests/fixtures/schema-v1.0.sql'), 'utf8'));
  await prisma.$executeRawUnsafe(`INSERT INTO "categories" ("id","name") VALUES (1,'منظفات ملابس'),(2,'معطرات'),(3,'قسم جديد')`);
  await prisma.$executeRawUnsafe(
    `INSERT INTO "products" ("id","name","sku","categoryId","purchasePrice","avgCost","sellingPrice","stockQty","minStock","isActive","createdAt","updatedAt") VALUES (1,'مسحوق قديم','P0001',1,50,50,75,10,2,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
  );
  const cols = async (t: string) => (await prisma.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${t}")`)).map((c) => c.name);
  check('القاعدة القديمة بدون الأعمدة الجديدة', !(await cols('products')).includes('imagePath'));
  const applied = await runMigrations(() => undefined);
  check('تطبيق الترقية 001', applied.includes('001_category_color_product_image'), applied);
  check('عمود categories.color أُضيف', (await cols('categories')).includes('color'));
  check('عمود products.imagePath أُضيف', (await cols('products')).includes('imagePath'));
  check('نسخة من ملف القاعدة قبل الترقية', fs.existsSync(`${DB}.before-001_category_color_product_image.bak`));
  const old = await prisma.product.findUnique({ where: { id: 1 } });
  check('بيانات المنتج القديم سليمة', old?.name === 'مسحوق قديم' && old?.stockQty === 10 && old?.avgCost === 50 && old?.imagePath === null);
  const cats = await prisma.category.findMany({ orderBy: { id: 'asc' } });
  check('لون افتراضي: منظفات ملابس وردي', cats[0].color === '#ec4899', cats[0].color);
  check('لون افتراضي: معطرات بنفسجي', cats[1].color === '#8b5cf6', cats[1].color);
  check('تصنيف جديد يأخذ اللون الافتراضي المحايد', cats[2].color === '#64748b', cats[2].color);
  check('إعادة تشغيل الترقية لا تفعل شيئًا', (await runMigrations(() => undefined)).length === 0);
  await seedBase();

  server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  let cookie = '';
  const call = async (method: string, url: string, body?: unknown, raw?: { buf: Buffer; type: string }) => {
    const r = await fetch(base + url, {
      method,
      headers: { cookie, 'content-type': raw ? raw.type : 'application/json' },
      body: raw ? new Uint8Array(raw.buf) : body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') ?? '';
    return { status: r.status, data: ct.includes('json') ? ((await r.json()) as any) : null, type: ct };
  };
  const upload = (buf: Buffer, name: string, type = 'image/png') => call('POST', `/product-images?name=${encodeURIComponent(name)}`, undefined, { buf, type });

  await call('POST', '/setup', { shopName: 'اختبار', ownerName: 'مالك', ownerUsername: 'owner1', ownerPassword: 'owner-pass' });

  console.log('\n■ رفع الصور والتحقق');
  const up1 = await upload(PNG, 'مسحوق غسيل.png');
  check('رفع صورة PNG', up1.status === 200 && !!up1.data.fileName, up1.data);
  check('الاسم المحفوظ فريد وليس Base64', /^مسحوق-غسيل-[a-z0-9]+\.png$/.test(up1.data.fileName), up1.data.fileName);
  const up1b = await upload(PNG, 'مسحوق غسيل.png');
  check('رفع نفس الاسم مرة أخرى لا يستبدل الأول (منع التصادم)', up1b.data.fileName !== up1.data.fileName);
  check('رفع JPG', (await upload(JPG, 'a.jpg', 'image/jpeg')).status === 200);
  check('رفع JPEG', (await upload(JPG, 'b.jpeg', 'image/jpeg')).status === 200);
  check('رفع WEBP', (await upload(WEBP, 'c.webp', 'image/webp')).status === 200);
  check('رفض امتداد غير مسموح (GIF)', (await upload(PNG, 'x.gif', 'image/gif')).status === 400);
  const mismatch = await upload(JPG, 'fake.png');
  check('رفض ملف امتداده لا يطابق محتواه', mismatch.status === 400 && /لا يطابق/.test(mismatch.data.error), mismatch.data);
  check('رفض ملف ليس صورة', (await upload(Buffer.from('hello world'), 'x.png')).status === 400);
  const big = await upload(Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), 'big.png');
  check('رفض صورة أكبر من 5 ميجابايت', big.status === 400 || big.status === 413, big.status);
  check('رفض اسم يحاول الخروج من المجلد', (await call('GET', '/product-images/file/..%2F..%2F.env')).status === 404);

  console.log('\n■ إضافة وتعديل المنتجات بالصور');
  const pNo = await call('POST', '/products', { name: 'منتج بدون صورة', sellingPrice: 20, purchasePrice: 12, categoryId: 1, openingQty: 10 });
  check('إضافة منتج بدون صورة', pNo.status === 200, pNo.data);
  const pImg = await call('POST', '/products', { name: 'منتج بصورة', sellingPrice: 30, purchasePrice: 18, categoryId: 2, openingQty: 8, imagePath: up1.data.fileName });
  check('إضافة منتج بصورة', pImg.status === 200, pImg.data);
  let prod = (await call('GET', `/products/${pImg.data.id}`)).data;
  check('المنتج يحفظ اسم الملف فقط', prod.imagePath === up1.data.fileName);
  check('لون التصنيف يظهر مع المنتج', prod.categoryColor === '#8b5cf6');
  const img = await call('GET', `/product-images/file/${encodeURIComponent(up1.data.fileName)}`);
  check('عرض ملف الصورة', img.status === 200 && img.type.includes('image/png'));
  check('رفض صورة غير موجودة في المجلد', (await call('POST', '/products', { name: 'خطأ', sellingPrice: 1, imagePath: 'not-there.png' })).status === 400);
  check('رفض اسم صورة غير آمن', (await call('POST', '/products', { name: 'خطأ2', sellingPrice: 1, imagePath: '../secret.png' })).status === 400);

  const put = (id: number, extra: any) => call('PUT', `/products/${id}`, { name: 'منتج بصورة', sellingPrice: 30, purchasePrice: 18, categoryId: 2, isActive: true, ...extra });
  check('تغيير صورة المنتج', (await put(pImg.data.id, { imagePath: up1b.data.fileName })).status === 200 && (await call('GET', `/products/${pImg.data.id}`)).data.imagePath === up1b.data.fileName);
  check('تعديل بدون إرسال الصورة لا يمسحها', (await put(pImg.data.id, {})).status === 200 && (await call('GET', `/products/${pImg.data.id}`)).data.imagePath === up1b.data.fileName);
  await put(pImg.data.id, { imagePath: null });
  check('إزالة الصورة من المنتج', (await call('GET', `/products/${pImg.data.id}`)).data.imagePath === null);
  check('إزالة الصورة لا تحذف الملف', fs.existsSync(path.join(IMG, up1b.data.fileName)));

  console.log('\n■ حماية الملفات المشتركة والمفقودة');
  const pShare = await call('POST', '/products', { name: 'منتج يشارك الصورة', sellingPrice: 5, imagePath: up1.data.fileName });
  await put(pImg.data.id, { imagePath: up1.data.fileName });
  const delUsed = await call('DELETE', `/product-images/${encodeURIComponent(up1.data.fileName)}`);
  check('منع حذف صورة مستخدمة في منتجات', delUsed.status === 409 && /مستخدمة/.test(delUsed.data.error), delUsed.data);
  check('حذف صورة غير مستخدمة', (await call('DELETE', `/product-images/${encodeURIComponent(up1b.data.fileName)}`)).status === 200 && !fs.existsSync(path.join(IMG, up1b.data.fileName)));
  // صورة وُضعت يدويًا في المجلد
  fs.writeFileSync(path.join(IMG, 'صورة يدوية.png'), PNG);
  const lib = (await call('GET', '/product-images')).data;
  check('مكتبة الصور تعرض الصور المضافة يدويًا', lib.files.some((f: any) => f.fileName === 'صورة يدوية.png'));
  check('مكتبة الصور تعرض المنتجات المستخدمة لكل صورة', lib.files.find((f: any) => f.fileName === up1.data.fileName)?.products.length === 2);
  check('اختيار صورة يدوية لمنتج', (await put(pNo.data.id, { name: 'منتج بدون صورة', sellingPrice: 20, purchasePrice: 12, categoryId: 1, imagePath: 'صورة يدوية.png' })).status === 200);
  // صورة مفقودة: الملف حُذف من خارج البرنامج
  fs.unlinkSync(path.join(IMG, 'صورة يدوية.png'));
  check('صورة مفقودة → 404 (والواجهة تعرض أيقونة بديلة)', (await call('GET', `/product-images/file/${encodeURIComponent('صورة يدوية.png')}`)).status === 404);
  const list = await call('GET', '/products');
  check('قائمة المنتجات تعمل رغم الصورة المفقودة', list.status === 200 && list.data.length >= 4);
  check('المكتبة تكشف الصور المفقودة', (await call('GET', '/product-images')).data.missing.some((m: any) => m.fileName === 'صورة يدوية.png'));
  check('تعديل منتج صورته مفقودة دون تغييرها مسموح', (await put(pNo.data.id, { name: 'منتج بدون صورة', sellingPrice: 21, purchasePrice: 12, categoryId: 1 })).status === 200);

  console.log('\n■ ألوان التصنيفات');
  const catList = (await call('GET', '/categories')).data;
  check('التصنيفات تعرض ألوانها', catList.find((c: any) => c.id === 1).color === '#ec4899');
  check('تغيير لون تصنيف', (await call('PUT', '/categories/1', { name: 'منظفات ملابس', color: '#123456' })).status === 200);
  check('لون المنتج يتبع لون التصنيف الجديد', (await call('GET', `/products/${pNo.data.id}`)).data.categoryColor === '#123456');
  await call('PUT', '/categories/1', { name: 'منظفات ملابس', color: null });
  check('العودة للون الافتراضي', (await call('GET', '/categories')).data.find((c: any) => c.id === 1).color === '#ec4899');
  check('تعديل الاسم دون إرسال اللون يحفظ اللون', (await call('PUT', '/categories/2', { name: 'معطرات' })).status === 200 && (await call('GET', '/categories')).data.find((c: any) => c.id === 2).color === '#8b5cf6');
  check('رفض لون غير صالح', (await call('PUT', '/categories/1', { name: 'منظفات ملابس', color: 'red' })).status === 400);
  const newCat = await call('POST', '/categories', { name: 'قسم بدون لون' });
  check('تصنيف جديد بلون افتراضي محايد', (await call('GET', '/categories')).data.find((c: any) => c.id === newCat.data.id).color === '#64748b');

  console.log('\n■ البيع والمخزون والحسابات لم تتأثر');
  const pm = (await call('GET', '/payment-methods')).data.find((m: any) => m.code === 'cash').id;
  await call('POST', '/cash/movements', { type: 'DEPOSIT', cashboxId: (await call('GET', '/cashboxes')).data[0].id, amount: 100 });
  const lookup = await call('GET', '/products/lookup?code=P0001');
  check('البحث بالكود ما زال يعمل', lookup.status === 200 && lookup.data.name === 'مسحوق قديم');
  const sale = await call('POST', '/sales', { items: [{ productId: pImg.data.id, quantity: 2 }, { productId: 1, quantity: 1 }], payments: [{ paymentMethodId: pm, amount: 135 }] });
  check('إتمام بيع لمنتج بصورة ومنتج قديم', sale.status === 200, sale.data);
  check('خصم المخزون صحيح', (await call('GET', `/products/${pImg.data.id}`)).data.stockQty === 6 && (await call('GET', '/products/1')).data.stockQty === 9);
  const sum = (await call('GET', '/reports/summary')).data;
  check('الأرباح صحيحة (2×(30−18) + (75−50) = 49)', Math.abs(sum.grossProfit - 49) < 0.01, sum.grossProfit);
  const cash = (await call('GET', '/cashboxes')).data[0].balance;
  check('الخزينة صحيحة (100 + 135)', Math.abs(cash - 235) < 0.01, cash);

  console.log('\n■ النسخ الاحتياطي');
  check('إنشاء نسخة احتياطية', (await call('POST', '/backups')).status === 200);
  check('النسخة تشمل صور المنتجات', fs.existsSync(path.join(BK, 'product-images', up1.data.fileName)));
} catch (e) {
  failures.push('exception');
  console.error(e);
} finally {
  server?.close();
  await prisma.$disconnect();
  console.log(`\n${failures.length ? '✘' : '✔'} النتيجة: ${passed} ناجح، ${failures.length} فاشل`);
  if (failures.length) console.log('الفاشل:', failures.join(' | '));
  process.exit(failures.length ? 1 : 0);
}
