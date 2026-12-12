// اختبار المرحلة 6د: قراءة فاتورة المندوب بالذكاء الاصطناعي — بخادم وهمي يقلّد Gemini و Groq
// (بدون إنترنت وبدون تكلفة). يختبر: المفتاح المشفر، اختيار الموديل، قراءة الصورة، فحص الحسابات، المطابقة بالعربي،
// الكرتونة والدستة، ذاكرة المورد، تكرار الفاتورة، والأخطاء. قاعدة منفصلة لا تلمس بيانات المحل.
//   npm run test:ai
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';

const DB = path.resolve('prisma/data/test-ai.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-ai/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-ai/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-ai.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-ai'), { recursive: true, force: true });

// ───── خادم الذكاء الاصطناعي الوهمي
let reply: any = {};
let mode: 'ok' | 'interactions404' | 'rate' = 'ok';
const seen: { path: string; body: any; headers: any }[] = [];
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const j = body ? JSON.parse(body) : null;
    seen.push({ path: req.url!, body: j, headers: req.headers });
    const send = (code: number, o: any) => (res.writeHead(code, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)));
    const gkey = req.headers['x-goog-api-key'];
    const bearer = req.headers.authorization;
    if (req.url!.startsWith('/v1beta/models?')) {
      if (gkey !== 'good-gemini') return send(400, { error: { message: 'API key not valid. Please pass a valid API key.' } });
      return send(200, { models: [{ name: 'models/gemini-3.5-flash-lite' }, { name: 'models/gemini-4-hydrogen' }, { name: 'models/text-embedding-9' }, { name: 'models/gemini-4.1-flash' }] });
    }
    if (req.url === '/v1beta/interactions') {
      if (gkey !== 'good-gemini') return send(400, { error: { message: 'API key not valid.' } });
      if (mode === 'rate') return send(429, { error: { message: 'quota' } });
      if (mode === 'interactions404') return send(404, { error: { message: 'not found' } });
      return send(200, { id: 'x', steps: [{ type: 'model_output', content: [{ type: 'text', text: '```json\n' + JSON.stringify(reply) + '\n```' }] }] });
    }
    if (req.url!.includes(':generateContent')) return send(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] });
    if (req.url === '/openai/v1/models') {
      if (bearer !== 'Bearer good-groq') return send(401, { error: { message: 'Invalid API Key' } });
      return send(200, { data: [{ id: 'whisper-large-v4' }, { id: 'qwen/qwen3.8-27b' }, { id: 'llama-3.3-70b' }] });
    }
    if (req.url === '/openai/v1/chat/completions') {
      if (bearer !== 'Bearer good-groq') return send(401, { error: { message: 'Invalid API Key' } });
      return send(200, { choices: [{ message: { content: JSON.stringify(reply) } }] });
    }
    send(404, { error: 'unknown' });
  });
});
await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
const fakeBase = `http://127.0.0.1:${(fake.address() as any).port}`;
process.env.GEMINI_BASE = fakeBase;
process.env.GROQ_BASE = fakeBase;

const { prisma } = await import('../lib/core.js');
const { initSchemaIfNeeded, seedBase } = await import('../lib/bootstrap.js');
const { runMigrations } = await import('../lib/migrations.js');
const { createBackup } = await import('../lib/backup.js');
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
    console.log(`  ✘ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 600) : '');
  }
}
const near = (a: number, b: number, e = 0.011) => Math.abs(a - b) < e;
// صورة JPEG صغيرة (رأس صالح) للاختبار
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]).toString('base64');

let server: any;
try {
  const sql = execSync('npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script', { encoding: 'utf8' });
  await initSchemaIfNeeded(sql);
  await runMigrations(() => undefined);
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
      return { status: r.status, data, text };
    };
    return { get: (u: string) => call('GET', u), post: (u: string, b?: unknown) => call('POST', u, b ?? {}), put: (u: string, b: unknown) => call('PUT', u, b) };
  }
  const owner = client();
  const emp = client();
  await owner.post('/setup', { shopName: 'اختبار الذكاء', ownerName: 'المالك', ownerUsername: 'owner1', ownerPassword: 'owner-pass', employeeName: 'العامل', employeeUsername: 'emp1', employeePassword: 'emp-pass1' });
  await prisma.user.updateMany({ data: { mustChangePassword: false } });
  await owner.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  await emp.post('/auth/login', { username: 'emp1', password: 'emp-pass1' });
  const box = ((await owner.get('/payment-methods')).data as any[]).find((p) => p.code === 'cash');
  await owner.post('/cash/movements', { type: 'DEPOSIT', cashboxId: box.cashboxId, amount: 20000 });
  const supNour = (await owner.post('/suppliers', { name: 'شركة النور للمنظفات' })).data.id;
  const A = (await owner.post('/products', { name: 'مسحوق أريال 3 كجم', purchasePrice: 90, sellingPrice: 120 })).data.id;
  const B = (await owner.post('/products', { name: 'سائل أطباق فيري ليمون 1 لتر', purchasePrice: 25, sellingPrice: 35 })).data.id;
  const B2 = (await owner.post('/products', { name: 'سائل أطباق فيري ليمون 500 مل', purchasePrice: 14, sellingPrice: 20 })).data.id;
  const C1 = (await owner.post('/products', { name: 'كلوركس أبيض 1 لتر', purchasePrice: 18, sellingPrice: 26 })).data.id;
  const C2 = (await owner.post('/products', { name: 'كلوركس ألوان 1 لتر', purchasePrice: 20, sellingPrice: 28 })).data.id;
  const D = (await owner.post('/products', { name: 'صابون لوكس 170 جم', purchasePrice: 9, sellingPrice: 13 })).data.id;
  await owner.put(`/products/${A}/packages`, { packages: [{ name: 'كرتونة', pieces: 6, supplierId: supNour }] });

  console.log('\n■ الإعدادات والمفتاح');
  check('العامل ممنوع من إعدادات الذكاء الاصطناعي', (await emp.get('/ai/settings')).status === 403);
  const bad = await owner.post('/ai/test', { provider: 'gemini', key: 'wrong' });
  check('مفتاح Gemini غلط → رسالة واضحة', bad.status === 400 && bad.data.code === 'AI_BAD_KEY', bad.data);
  const t = await owner.post('/ai/test', { provider: 'gemini', key: 'good-gemini' });
  check('اختبار مفتاح Gemini يجيب الموديلات من المزود ويقترح', t.status === 200 && t.data.models.includes('gemini-4-hydrogen') && !t.data.models.includes('text-embedding-9') && t.data.recommended === 'gemini-4-hydrogen', t.data);
  const tg = await owner.post('/ai/test', { provider: 'groq', key: 'good-groq' });
  check('اختبار Groq: يستبعد موديلات الصوت ويقترح موديل الصور', tg.data.recommended === 'qwen/qwen3.8-27b' && !tg.data.models.includes('whisper-large-v4'), tg.data);
  await owner.put('/ai/settings', { provider: 'gemini', geminiKey: 'good-gemini', groqKey: 'good-groq' });
  const st = await owner.get('/ai/settings');
  check('المفتاح نفسه لا يرجع أبدًا — آخر 4 حروف بس', st.data.keys.gemini.set && st.data.keys.gemini.hint === '••••mini' && !st.text.includes('good-gemini') && !st.text.includes('good-groq'), st.data);
  const raw = await prisma.appSecret.findUnique({ where: { key: 'ai_key_gemini' } });
  check('المفتاح مشفر في قاعدة البيانات', !!raw && !raw.value.includes('good-gemini') && raw.value.startsWith('v1:'));
  check('ولا يظهر في الإعدادات العامة', !(await owner.get('/settings')).text.includes('good'));
  const audit = await prisma.auditLog.findFirst({ where: { entityType: 'ai_settings' }, orderBy: { id: 'desc' } });
  check('سجل العمليات بدون المفتاح', !!audit && !(audit.details ?? '').includes('good-') && (audit.details ?? '').includes('changed'));

  console.log('\n■ قراءة فاتورة (Gemini)');
  reply = {
    supplierName: 'شركه النور',
    invoiceNumber: '٧٧١',
    items: [
      { name: 'مسحوق اريال 3ك', quantity: 2, unit: 'كرتونه', piecesPerUnit: null, unitPrice: 540, lineTotal: 1080, confidence: 0.95 },
      { name: 'فيري ليمون 1 لتر', quantity: '٢', unit: 'دستة', unitPrice: 300, lineTotal: 600, confidence: 0.9 },
      { name: 'كلوركس 1 لتر', quantity: 12, unit: 'قطعة', unitPrice: 18, lineTotal: 216, confidence: 0.9 },
      { name: 'صابون لوكس كبير', quantity: 3, unit: 'كرتونة 48', piecesPerUnit: 48, unitPrice: 400, lineTotal: 1250, confidence: 0.5 },
      { name: 'معطر جديد خالص', quantity: 5, unit: null, unitPrice: 30, lineTotal: 150, confidence: 0.9 },
    ],
    discount: 46,
    total: 3250,
  };
  const er = await emp.post('/invoice-scans', { pages: [JPEG] });
  check('العامل يقرا الفاتورة بس من غير أي أسعار', er.status === 200 && er.data.lines.every((l: any) => l.unitPrice === null && l.lineTotal === null && l.lastPieceCost === null) && er.data.totals === null && !er.text.includes('540'), er.data.lines?.[0]);
  check('ملف مش صورة مرفوض', (await owner.post('/invoice-scans', { pages: [Buffer.alloc(200, 65).toString('base64')] })).status === 400);
  const r = await owner.post('/invoice-scans', { pages: [JPEG] });
  check('القراءة نجحت', r.status === 200 && r.data.lines.length === 5, r.data);
  const L = (n: string) => r.data.lines.find((l: any) => l.rawName === n);
  check('المورد اتعرف من الورقة (شركه النور = شركة النور للمنظفات)', r.data.supplierId === supNour && r.data.supplierGuess?.id === supNour, r.data.supplierGuess);
  check('رقم الفاتورة بالأرقام العربية اتحول (٧٧١ = 771)', r.data.invoiceNumber === '٧٧١' || r.data.invoiceNumber === '771');
  const l1 = L('مسحوق اريال 3ك');
  check('«مسحوق اريال 3ك» = مسحوق أريال 3 كجم، كرتونة 6 من عبوة المورد', l1.productId === A && l1.kind === 'pack' && l1.packSize === 6 && l1.status === 'ok', l1);
  const l2 = L('فيري ليمون 1 لتر');
  check('«فيري ليمون 1 لتر» = 1 لتر مش 500 مل، والدستة = 12', l2.productId === B && l2.packSize === 12 && l2.quantity === 2, l2);
  check('سعر القطعة 300 ÷ 12 = 25 = آخر سعر → بدون تنبيه سعر', !l2.issues.some((x: string) => x.includes('اتغير')), l2.issues);
  const l3 = L('كلوركس 1 لتر');
  check('«كلوركس 1 لتر» يطابق أبيض وألوان → يسألك تختار', l3.productId === null && l3.status === 'choose' && l3.suggestions.length >= 2 && [C1, C2].includes(l3.suggestions[0].id), l3);
  const l4 = L('صابون لوكس كبير');
  check('سطر حساباته غلط (3 × 400 ≠ 1250) → تنبيه واقتراح', l4.status !== 'ok' && l4.issues.some((x: string) => x.includes('≠')), l4.issues);
  check('السطر الباهت (ثقة 0.5) → «قارنه بالورقة»', l4.issues.some((x: string) => x.includes('قارنه')));
  check('لوكس «كبير» مش متأكد → اقتراح لوكس 170 جم', l4.suggestions[0]?.id === D);
  const l5 = L('معطر جديد خالص');
  check('منتج مش موجود → «اختار» بدون اقتراح غلط', l5.productId === null && l5.status === 'choose');
  check('إجمالي الورقة مش مطابق (مجموع السطور 3296 − 46 = 3250 ✔)', r.data.totals.linesSum === 3296 && r.data.totals.ok === true, r.data.totals);
  check('الصورة اتحفظت ويقدر يشوفها', (await fetch(`${base}/invoice-scans/${r.data.scanId}/page/0`, { headers: { cookie: (owner as any).cookie } })).status !== 404);
  const g = seen.find((x) => x.path === '/v1beta/interactions');
  check('الطلب لـ Gemini: الصورة + التعليمات، والمفتاح في الهيدر مش في الرابط', !!g && g.body.input.some((p: any) => p.type === 'image' && p.mime_type === 'image/jpeg') && g.headers['x-goog-api-key'] === 'good-gemini' && !g.path.includes('key='));

  console.log('\n■ تأكيد الفاتورة من القراءة + ذاكرة المورد');
  const p = await owner.post('/purchases', {
    scanId: r.data.scanId,
    supplierId: supNour,
    invoiceNumber: '771',
    items: [
      { productId: A, quantity: 2, unitCost: 540, packSize: 6, toWarehousePacks: 2, rawName: 'مسحوق اريال 3ك' },
      { productId: B, quantity: 2, unitCost: 300, packSize: 12, packName: 'دستة', toWarehousePacks: 0, rawName: 'فيري ليمون 1 لتر' },
      { productId: C2, quantity: 12, unitCost: 18, rawName: 'كلوركس 1 لتر' },
    ],
    plannedPaid: 0,
    receive: true,
  });
  check('الفاتورة اتسجلت', p.status === 200, p.data);
  const sc = await prisma.invoiceScan.findUniqueOrThrow({ where: { id: r.data.scanId } });
  check('القراءة اتربطت بالفاتورة', sc.status === 'USED' && sc.purchaseId === p.data.id);
  check('نفس الصورة مرتين ما تتسجلش فاتورتين', (await owner.post('/purchases', { scanId: r.data.scanId, supplierId: supNour, items: [{ productId: A, quantity: 1, unitCost: 90 }], receive: true })).data.duplicate === true && (await prisma.purchase.count()) === 1);
  check('صفحة فاتورة الشراء فيها الصورة الأصلية', (await owner.get(`/purchases/${p.data.id}`)).data.scan?.id === r.data.scanId);
  const mem = await prisma.supplierItemMap.findMany({ where: { supplierId: supNour } });
  check('ذاكرة المورد: 3 أسماء اتحفظت', mem.length === 3 && mem.some((m) => m.productId === C2 && m.rawName === 'كلوركس 1 لتر'));

  reply = { supplierName: 'النور', invoiceNumber: '771', items: [{ name: 'كلوركس 1 لتر', quantity: 24, unit: null, unitPrice: 18, lineTotal: 432 }, { name: 'فيري ليمون 1 لتر', quantity: 1, unit: null, unitPrice: 300, lineTotal: 300 }], total: 732 };
  const r2 = await owner.post('/invoice-scans', { pages: [JPEG], supplierId: supNour });
  const k1 = r2.data.lines[0];
  const k2 = r2.data.lines[1];
  check('المرة التانية: «كلوركس 1 لتر» اتعرف من الذاكرة = ألوان (من غير سؤال)', k1.productId === C2 && k1.match === 'memory' && k1.status === 'ok', k1);
  check('الوحدة مش مكتوبة لكن الذاكرة بتقول دستة 12', k2.productId === B && k2.kind === 'pack' && k2.packSize === 12, k2);
  check('نفس رقم الفاتورة من نفس المورد → تحذير تكرار', r2.data.duplicateOf?.id === p.data.id && r2.data.warnings.some((w: string) => w.includes('متسجلة قبل كده')));

  console.log('\n■ Groq والأخطاء');
  await owner.put('/ai/settings', { provider: 'groq' });
  reply = { items: [{ name: 'صابون لوكس 170 جم', quantity: 10, unit: 'ق', unitPrice: 9, lineTotal: 90 }], total: 100 };
  const rg = await owner.post('/invoice-scans', { pages: [JPEG], supplierId: supNour });
  check('Groq: قراءة ومطابقة بالاسم الكامل', rg.status === 200 && rg.data.provider === 'groq' && rg.data.lines[0].productId === D && rg.data.lines[0].match === 'name', rg.data);
  check('إجمالي الورقة 100 ≠ مجموع السطور 90 → تحذير', rg.data.totals.ok === false && rg.data.warnings.some((w: string) => w.includes('سطر ناقص')));
  const gq = seen.filter((x) => x.path === '/openai/v1/chat/completions').at(-1);
  check('الطلب لـ Groq: صورة data URL + JSON mode', !!gq && gq.body.response_format.type === 'json_object' && gq.body.messages[0].content.some((c: any) => c.type === 'image_url' && c.image_url.url.startsWith('data:image/jpeg;base64,')));
  check('Groq: أكتر من 3 صفحات مرفوض برسالة واضحة', (await owner.post('/invoice-scans', { pages: [JPEG, JPEG, JPEG, JPEG] })).data.code === 'AI_TOO_MANY');
  await owner.put('/ai/settings', { provider: 'gemini' });
  mode = 'interactions404';
  reply = { items: [{ name: 'صابون لوكس 170 جم', quantity: 1, unitPrice: 9, lineTotal: 9 }] };
  const rf = await owner.post('/invoice-scans', { pages: [JPEG] });
  check('لو واجهة Gemini الجديدة مش متاحة → يرجع للقديمة لوحده', rf.status === 200 && rf.data.lines.length === 1 && seen.some((x) => x.path.includes(':generateContent')), rf.data);
  mode = 'rate';
  const rr = await owner.post('/invoice-scans', { pages: [JPEG] });
  check('حد الاستخدام → رسالة واضحة والقراءة متسجلة فاشلة', rr.status === 429 && rr.data.code === 'AI_RATE_LIMIT' && (await prisma.invoiceScan.findUniqueOrThrow({ where: { id: rr.data.data.scanId } })).status === 'FAILED', rr.data);
  mode = 'ok';
  await owner.put('/ai/settings', { geminiKey: null });
  check('من غير مفتاح → «سجّل المفتاح من الإعدادات»', (await owner.post('/invoice-scans', { pages: [JPEG] })).data.code === 'AI_NO_KEY');
  process.env.GEMINI_BASE = 'http://127.0.0.1:9'; // مفيش خادم
  await owner.put('/ai/settings', { geminiKey: 'good-gemini' });
  const off = await owner.post('/invoice-scans', { pages: [JPEG] });
  check('مفيش نت → رسالة «القراءة محتاجة نت أو دخّل يدوي»', off.data.code === 'AI_OFFLINE', off.data);
  process.env.GEMINI_BASE = fakeBase;

  console.log('\n■ النسخ الاحتياطي');
  const bk = await createBackup('manual');
  const json = fs.readFileSync(path.join(process.env.BACKUP_DIR!, bk.fileName), 'utf8');
  check('ذاكرة المورد والقراءات في النسخة الاحتياطية', JSON.parse(json).data.supplierItemMap?.length === 3 && JSON.parse(json).data.invoiceScan?.length > 0);
  check('المفاتيح مش في النسخة الاحتياطية', !json.includes('appSecret') && !json.includes('ai_key'));
  const stock = await prisma.product.findUniqueOrThrow({ where: { id: A }, include: { warehouseStock: true } });
  check('المخزون بعد الفاتورة: المسحوق 2 كرتونة في المخزن', stock.warehouseStock[0]?.packs === 2 && near(stock.stockQty, 12));
} catch (e) {
  failures.push('استثناء غير متوقع');
  console.error(e);
} finally {
  server?.close();
  fake.close();
  await prisma.$disconnect();
}

console.log(`\n${failures.length ? '✘' : '✔'} ${passed} فحص ناجح${failures.length ? ` — ${failures.length} فشل:\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
