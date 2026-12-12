// اختبار المرحلة 4 (الجرد من الموبايل): المخزون لا يتغير قبل الاعتماد، المبيعات أثناء الجرد محسوبة صح،
// الإرسال والاعتماد حسب الصلاحية، منع التكرار، وتسجيل كل شيء. قاعدة منفصلة لا تلمس بيانات المحل.
//   npm run test:count
import path from 'node:path';
import fs from 'node:fs';

const DB = path.resolve('prisma/data/test-count.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-count/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-count/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-count.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-count'), { recursive: true, force: true });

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
const near = (a: number, b: number) => Math.abs(a - b) < 0.0011;

let server: any;
try {
  console.log('\n■ ترقية قاعدة قديمة فيها جرد سابق');
  await initSchemaIfNeeded(fs.readFileSync(path.resolve('src/tests/fixtures/schema-v1.0.sql'), 'utf8'));
  await prisma.$executeRawUnsafe(`INSERT INTO "products" ("id","name","sku","purchasePrice","avgCost","sellingPrice","stockQty","minStock","isActive","createdAt","updatedAt") VALUES (1,'منتج قديم','P0001',5,5,9,7,0,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`);
  await prisma.$executeRawUnsafe(`INSERT INTO "stock_counts" ("id","countDate","status","createdBy") VALUES (1,CURRENT_TIMESTAMP,'APPROVED',1)`);
  await prisma.$executeRawUnsafe(`INSERT INTO "stock_count_items" ("id","stockCountId","productId","systemQty","actualQty") VALUES (1,1,1,7,7)`);
  const applied = await runMigrations(() => undefined);
  check('تطبيق الترقية 004', applied.includes('004_stock_count_tracking'), applied);
  const cols = async (t: string) => (await prisma.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${t}")`)).map((c) => c.name);
  check('أعمدة تتبع العدّ أُضيفت', (await cols('stock_count_items')).includes('countedAt') && (await cols('stock_counts')).includes('submittedAt'));
  const oldCount = await prisma.stockCount.findUnique({ where: { id: 1 }, include: { items: true } });
  check('الجرد القديم سليم', oldCount?.status === 'APPROVED' && oldCount.items[0].actualQty === 7);
  await seedBase();
  const emp = await prisma.role.findUniqueOrThrow({ where: { name: 'employee' }, include: { permissions: { include: { permission: true } } } });
  check('العامل يأخذ صلاحية «إجراء الجرد» افتراضيًا', emp.permissions.some((p) => p.permission.key === 'inventory.count'));
  check('لكن ليس «اعتماد الجرد»', !emp.permissions.some((p) => p.permission.key === 'inventory.adjust'));

  console.log('\n■ الصلاحية الجديدة على نسخة مثبتة قبلها');
  const countPerm = await prisma.permission.findUniqueOrThrow({ where: { key: 'inventory.count' } });
  await prisma.rolePermission.deleteMany({ where: { permissionId: countPerm.id } });
  await prisma.permission.delete({ where: { id: countPerm.id } }); // كأن النسخة قديمة لا تعرف الصلاحية
  await seedBase();
  const p2 = await prisma.permission.findUniqueOrThrow({ where: { key: 'inventory.count' } });
  check('عند الترقية تُمنح للعامل الموجود', (await prisma.rolePermission.count({ where: { roleId: emp.id, permissionId: p2.id } })) === 1);
  await prisma.rolePermission.deleteMany({ where: { roleId: emp.id, permissionId: p2.id } });
  await seedBase();
  check('لو سحبها صاحب المحل لا تعود مع إعادة التشغيل', (await prisma.rolePermission.count({ where: { roleId: emp.id, permissionId: p2.id } })) === 0);
  await prisma.rolePermission.create({ data: { roleId: emp.id, permissionId: p2.id } });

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
    return { get: (u: string) => call('GET', u), post: (u: string, b?: unknown) => call('POST', u, b ?? {}), put: (u: string, b: unknown) => call('PUT', u, b) };
  }
  const owner = client();
  const worker = client();
  await owner.post('/setup', { shopName: 'اختبار الجرد', ownerName: 'المالك', ownerUsername: 'owner1', ownerPassword: 'owner-pass', employeeName: 'العامل', employeeUsername: 'emp1', employeePassword: 'emp-pass1' });
  await prisma.user.updateMany({ data: { mustChangePassword: false } });
  await owner.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  await worker.post('/auth/login', { username: 'emp1', password: 'emp-pass1' });

  const A = (await owner.post('/products', { name: 'مسحوق أ', barcode: '5901234123457', purchasePrice: 40, sellingPrice: 60, openingQty: 20 })).data.id;
  const B = (await owner.post('/products', { name: 'معطر ب', barcode: '96385074', purchasePrice: 10, sellingPrice: 15, openingQty: 10 })).data.id;
  const C = (await owner.post('/products', { name: 'صابون ج', barcode: '036000291452', purchasePrice: 5, sellingPrice: 8, openingQty: 5 })).data.id;
  const cashPM = ((await owner.get('/payment-methods')).data as any[]).find((p) => p.code === 'cash').id;
  const stock = async (id: number) => (await prisma.product.findUniqueOrThrow({ where: { id } })).stockQty;
  const sell = (id: number, q: number, price: number) => worker.post('/sales', { items: [{ productId: id, quantity: q }], payments: [{ paymentMethodId: cashPM, amount: q * price }] });

  console.log('\n■ جرد بالمسح من الموبايل (العامل)');
  const cr = await worker.post('/stock-counts', { mode: 'scan' });
  check('العامل يبدأ جرد بالمسح (فارغ)', cr.status === 200);
  const id = cr.data.id;
  check('الجرد يبدأ بدون أصناف', (await worker.get(`/stock-counts/${id}`)).data.summary.items === 0);
  const sA = await worker.post(`/stock-counts/${id}/scan`, { code: '5901234123457' });
  check('مسح المنتج يضيفه للجرد ويعرض رصيده المسجل', sA.data.found && sA.data.added && sA.data.item.systemQty === 20 && sA.data.item.actualQty === null, sA.data);
  check('العامل لا يرى التكلفة في الجرد', sA.data.item.product.avgCost === undefined && sA.data.item.diffValue === undefined);
  const sA2 = await worker.post(`/stock-counts/${id}/scan`, { code: '5901234123457' });
  check('مسح نفس المنتج مرة ثانية لا يكرره في الجرد', sA2.data.added === false && sA2.data.item.id === sA.data.item.id);
  check('باركود غير مسجل → رسالة', (await worker.post(`/stock-counts/${id}/scan`, { code: '6223001234562' })).data.found === false);

  // بيع 3 قطع من أ بعد بدء الجرد وقبل عدّها
  await sell(A, 3, 60);
  check('بيع أثناء الجرد يعمل عادي (أ = 17)', near(await stock(A), 17));
  const itA = sA.data.item;
  const putA = await worker.put(`/stock-counts/${id}/items`, { items: [{ id: itA.id, actualQty: 16, prev: null }] });
  check('العامل يسجل الكمية الفعلية 16', putA.status === 200, putA.data);
  let d = (await worker.get(`/stock-counts/${id}`)).data;
  let rowA = d.items.find((i: any) => i.productId === A);
  check('رصيد النظام يُثبَّت لحظة العدّ (17 وليس 20)', rowA.systemQty === 17 && rowA.diff === -1, rowA);
  check('اسم من عدّ ووقت العدّ محفوظان', rowA.countedByName === 'العامل' && !!rowA.countedAt);

  const sB = await worker.post(`/stock-counts/${id}/scan`, { code: '96385074' });
  await worker.put(`/stock-counts/${id}/items`, { items: [{ id: sB.data.item.id, actualQty: 10, prev: null }] });
  // بيع قطعتين من ب بعد عدّها
  await sell(B, 2, 15);
  check('المخزون لم يتغير بسبب العدّ (أ 17، ب 8 بعد البيع)', near(await stock(A), 17) && near(await stock(B), 8));

  console.log('\n■ منع التكرار والتعارض');
  check('إعادة إرسال نفس الكمية لا تغيّر شيئًا', (await worker.put(`/stock-counts/${id}/items`, { items: [{ id: itA.id, actualQty: 16, prev: null }] })).status === 200);
  const conflict = await worker.put(`/stock-counts/${id}/items`, { items: [{ id: itA.id, actualQty: 30, prev: 5 }] });
  check('جهاز يرى قيمة قديمة → تعارض بدل الكتابة فوق عدّ غيره', conflict.status === 409 && conflict.data.code === 'COUNT_CONFLICT' && conflict.data.data[0].actualQty === 16, conflict.data);
  check('الكمية لم تتغير بعد التعارض', (await worker.get(`/stock-counts/${id}`)).data.items.find((i: any) => i.id === itA.id).actualQty === 16);
  check('كمية سالبة مرفوضة', (await worker.put(`/stock-counts/${id}/items`, { items: [{ id: itA.id, actualQty: -1 }] })).status === 400);
  const editTypo = await worker.put(`/stock-counts/${id}/items`, { items: [{ id: itA.id, actualQty: 15, prev: 16 }] });
  await sell(A, 1, 60); // بيع بعد العدّ
  await worker.put(`/stock-counts/${id}/items`, { items: [{ id: itA.id, actualQty: 16, prev: 15 }] });
  rowA = (await worker.get(`/stock-counts/${id}`)).data.items.find((i: any) => i.id === itA.id);
  check('تصحيح الكمية لا يغيّر رصيد النظام المثبّت (يبقى 17)', editTypo.status === 200 && rowA.systemQty === 17 && rowA.diff === -1, rowA);

  console.log('\n■ الإرسال للاعتماد');
  check('العامل لا يستطيع الاعتماد', (await worker.post(`/stock-counts/${id}/approve`)).status === 403);
  const sub = await worker.post(`/stock-counts/${id}/submit`);
  check('العامل ينهي العدّ ويرسله', sub.status === 200 && (await worker.get(`/stock-counts/${id}`)).data.status === 'SUBMITTED');
  const note = await prisma.notification.findFirst({ where: { entityType: 'stock_count', entityId: id } });
  check('صاحب المحل يصله تنبيه', note?.audience === 'owner' && note.message.includes('2 صنف'), note);
  check('إرسال مرتين لا يكرر', (await worker.post(`/stock-counts/${id}/submit`)).data.already === true && (await prisma.notification.count({ where: { entityType: 'stock_count', entityId: id } })) === 1);
  const locked = await worker.put(`/stock-counts/${id}/items`, { items: [{ id: itA.id, actualQty: 1, prev: 16 }] });
  check('العامل لا يعدّل بعد الإرسال', locked.status === 409 && locked.data.code === 'COUNT_LOCKED');
  check('ولا يمسح أصنافًا جديدة', (await worker.post(`/stock-counts/${id}/scan`, { code: '036000291452' })).status === 409);
  check('العامل لا يلغي جرد بعد إرساله', (await worker.post(`/stock-counts/${id}/cancel`)).status === 403);
  check('العامل لا يعيد فتحه', (await worker.post(`/stock-counts/${id}/reopen`)).status === 403);
  check('المالك يعيد فتحه للعامل', (await owner.post(`/stock-counts/${id}/reopen`)).status === 200);
  const sC = await worker.post(`/stock-counts/${id}/scan`, { code: '036000291452' });
  check('العامل يكمل العدّ بعد إعادة الفتح', sC.data.found && sC.data.added);
  await worker.post(`/stock-counts/${id}/submit`);

  console.log('\n■ المراجعة والاعتماد (المالك)');
  d = (await owner.get(`/stock-counts/${id}`)).data;
  check('المالك يرى الفروق وقيمتها بالتكلفة', d.summary.withDiff === 1 && near(d.summary.minus, -1) && d.summary.diffValue === -40, d.summary);
  check('صنف لم يُعدّ ظاهر كـ«لم يُعدّ»', d.items.find((i: any) => i.productId === C).actualQty === null && d.summary.counted === 2);
  check('صلاحيات الأزرار صحيحة للمالك', d.canApprove === true && d.canEdit === true);
  check('المخزون قبل الاعتماد لم يتغير (أ 16 بعد البيع، ب 8، ج 5)', near(await stock(A), 16) && near(await stock(B), 8) && near(await stock(C), 5));
  const ap = await owner.post(`/stock-counts/${id}/approve`);
  check('الاعتماد: صنف واحد فقط تمت تسويته', ap.status === 200 && ap.data.adjusted === 1, ap.data);
  check('أ = 15 (16 − فرق 1) — البيع بعد العدّ لم يُخصم مرتين', near(await stock(A), 15), await stock(A));
  check('ب = 8 (مطابق عند العدّ، والبيع بعده محسوب)', near(await stock(B), 8));
  check('ج = 5 (لم يُعدّ، لم يتغير)', near(await stock(C), 5));
  const mv = await prisma.stockMovement.findMany({ where: { referenceType: 'stock_count', referenceId: id } });
  check('حركة مخزون «جرد» واحدة مسجلة', mv.length === 1 && mv[0].movementType === 'COUNT' && mv[0].quantity === -1 && mv[0].productId === A);
  const apAudit = await prisma.auditLog.findFirst({ where: { action: 'APPROVE', entityType: 'stock_count', entityId: id } });
  const det = JSON.parse(apAudit?.details ?? '{}');
  check('سجل العمليات يحفظ تفاصيل التسوية باسم المعتمد', apAudit?.userId !== null && det.adjusted === 1 && det.lines?.[0]?.product === 'مسحوق أ' && det.lines[0].diff === -1, det);
  const acts = (await prisma.auditLog.findMany({ where: { entityType: 'stock_count', entityId: id } })).map((a) => a.action);
  check('كل خطوة مسجلة: إنشاء، إرسال، إعادة فتح، اعتماد', ['CREATE', 'SUBMIT', 'REOPEN', 'APPROVE'].every((a) => acts.includes(a)), acts);
  check('الاعتماد مرتين مرفوض', (await owner.post(`/stock-counts/${id}/approve`)).status === 409);
  check('لا تعديل بعد الاعتماد', (await owner.put(`/stock-counts/${id}/items`, { items: [{ id: itA.id, actualQty: 3 }] })).status === 409);
  check('لا إلغاء بعد الاعتماد', (await owner.post(`/stock-counts/${id}/cancel`)).status === 409);
  check('المخزون بعد المحاولات ما زال 15', near(await stock(A), 15));

  console.log('\n■ اعتماد من جهازين في نفس اللحظة');
  const id2 = (await owner.post('/stock-counts', { mode: 'scan' })).data.id;
  const it2 = (await owner.post(`/stock-counts/${id2}/scan`, { code: '036000291452' })).data.item;
  await owner.put(`/stock-counts/${id2}/items`, { items: [{ id: it2.id, actualQty: 9, prev: null }] });
  const owner2 = client();
  await owner2.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  const [r1, r2] = await Promise.all([owner.post(`/stock-counts/${id2}/approve`), owner2.post(`/stock-counts/${id2}/approve`)]);
  check('واحد فقط ينجح', [r1.status, r2.status].sort().join() === '200,409', [r1.status, r2.status]);
  check('التسوية تمت مرة واحدة (ج = 9)', near(await stock(C), 9), await stock(C));

  console.log('\n■ الإلغاء والجرد الكامل');
  const id3 = (await worker.post('/stock-counts', { mode: 'scan' })).data.id;
  const id4 = (await owner.post('/stock-counts', { mode: 'scan' })).data.id;
  check('العامل لا يلغي جرد غيره', (await worker.post(`/stock-counts/${id4}/cancel`)).status === 403);
  check('العامل يلغي جرده الجاري', (await worker.post(`/stock-counts/${id3}/cancel`)).status === 200);
  const full = await owner.post('/stock-counts', { mode: 'all' });
  const fd = (await owner.get(`/stock-counts/${full.data.id}`)).data;
  check('جرد كل المنتجات (شاشة الكمبيوتر) ما زال يعمل', fd.summary.items === 4 && fd.summary.counted === 0, fd.summary);
  check('الجرد لا يظهر لمن ليس له صلاحية', (await fetch(`${base}/stock-counts`)).status === 401);
  const list = (await worker.get('/stock-counts')).data as any[];
  check('قائمة الجرود بعدد ما تم عدّه', list.find((c) => c.id === id)?.countedCount === 2 && list.find((c) => c.id === id)?.statusName === 'معتمد');
} catch (e) {
  failures.push('استثناء غير متوقع');
  console.error(e);
} finally {
  server?.close();
  await prisma.$disconnect();
}

console.log(`\n${failures.length ? '✘' : '✔'} ${passed} فحص ناجح${failures.length ? ` — ${failures.length} فشل:\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
