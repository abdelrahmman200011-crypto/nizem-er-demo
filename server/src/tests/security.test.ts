// اختبار المرحلة 1 (الأساس الأمني للموبايل): ترقية 002، جلسات الأجهزة وإنهاؤها، حد الطلبات،
// رفض الطلبات من مواقع أخرى، ترويسات الأمان، والتحديث الحي (SSE) وفلترة المواضيع حسب الصلاحية.
// يعمل على قاعدة منفصلة ولا يلمس بيانات المحل.
//   npm run test:security
import path from 'node:path';
import fs from 'node:fs';

const DB = path.resolve('prisma/data/test-security.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-security/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-security/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-security.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-security'), { recursive: true, force: true });

const { prisma } = await import('../lib/core.js');
const { initSchemaIfNeeded, seedBase } = await import('../lib/bootstrap.js');
const { runMigrations } = await import('../lib/migrations.js');
const { createApp } = await import('../app.js');
const jwt = (await import('jsonwebtoken')).default;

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
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const ELECTRON_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) NizemER/1.5.0 Chrome/130.0.0.0 Electron/33.2.1 Safari/537.36';

let server: any;
try {
  console.log('\n■ ترقية قاعدة بيانات قديمة (جدول جديد فقط)');
  await initSchemaIfNeeded(fs.readFileSync(path.resolve('src/tests/fixtures/schema-v1.0.sql'), 'utf8'));
  await prisma.$executeRawUnsafe(
    `INSERT INTO "products" ("id","name","sku","purchasePrice","avgCost","sellingPrice","stockQty","minStock","isActive","createdAt","updatedAt") VALUES (1,'منتج قديم','P0001',50,50,75,10,2,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
  );
  const hasSessions = async () => (await prisma.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_sessions'`)).length > 0;
  check('القاعدة القديمة بدون جدول الجلسات', !(await hasSessions()));
  const applied = await runMigrations(() => undefined);
  check('تطبيق الترقية 002', applied.includes('002_user_sessions'), applied);
  check('جدول user_sessions أُنشئ', await hasSessions());
  const old = await prisma.product.findUnique({ where: { id: 1 } });
  check('بيانات المنتج القديم سليمة', old?.name === 'منتج قديم' && old?.stockQty === 10 && old?.avgCost === 50);
  check('نسخة من ملف القاعدة قبل الترقية', fs.readdirSync(path.dirname(DB)).some((f) => f.startsWith('test-security.db.before-')));
  check('إعادة تشغيل الترقية لا تفعل شيئًا', (await runMigrations(() => undefined)).length === 0);
  await seedBase();

  server = createApp().listen(0);
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}/api`;

  function client(ua = 'test-agent', extra: Record<string, string> = {}) {
    let cookie = '';
    const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
      const r = await fetch(base + url, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': ua, cookie, ...extra, ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const data = await r.json().catch(() => ({}));
      return { status: r.status, data: data as any, headers: r.headers };
    };
    return {
      get: (u: string, h?: Record<string, string>) => call('GET', u, undefined, h),
      post: (u: string, b?: unknown, h?: Record<string, string>) => call('POST', u, b ?? {}, h),
      put: (u: string, b: unknown) => call('PUT', u, b),
      get cookie() {
        return cookie;
      },
      set cookie(c: string) {
        cookie = c;
      },
    };
  }

  const setup = client();
  const st = await setup.post('/setup', {
    shopName: 'اختبار الأمان',
    ownerName: 'مالك',
    ownerUsername: 'owner1',
    ownerPassword: 'owner-pass',
    employeeName: 'عامل',
    employeeUsername: 'emp1',
    employeePassword: 'emp-pass1',
  });
  check('إعداد المحل لأول مرة', st.status === 200, st.data);
  await prisma.user.updateMany({ data: { mustChangePassword: false } });

  console.log('\n■ جلسات الأجهزة');
  const laptop = client(ELECTRON_UA);
  const phone = client(ANDROID_UA);
  const emp = client(ANDROID_UA);
  check('دخول المالك من اللابتوب', (await laptop.post('/auth/login', { username: 'owner1', password: 'owner-pass' })).status === 200);
  const ph = await phone.post('/auth/login', { username: 'owner1', password: 'owner-pass', remember: true });
  check('دخول المالك من الموبايل مع «تذكرني»', ph.status === 200);
  check('دخول العامل من موبايل', (await emp.post('/auth/login', { username: 'emp1', password: 'emp-pass1' })).status === 200);

  const sessions = (await laptop.get('/auth/sessions')).data as any[];
  check('المالك يرى كل الأجهزة (3 جلسات)', sessions.length >= 3, sessions.length);
  const lap = sessions.find((s) => s.current);
  check('الجهاز الحالي معلَّم', lap?.deviceName === 'برنامج سطح المكتب', lap);
  const phs = sessions.find((s) => s.userName === 'مالك' && !s.current);
  check('اسم الموبايل مفهوم (Android + الموديل)', /Android \(SM-A546E\) — Chrome/.test(phs?.deviceName ?? ''), phs?.deviceName);
  const days = (new Date(phs.expiresAt).getTime() - Date.now()) / 86400000;
  check('جلسة «تذكرني» 30 يومًا', days > 29 && days <= 30.01, days);
  const lapHours = (new Date(lap.expiresAt).getTime() - Date.now()) / 3600000;
  check('جلسة اللابتوب العادية 12 ساعة', lapHours > 11.9 && lapHours <= 12.01, lapHours);
  const empSessions = (await emp.get('/auth/sessions')).data as any[];
  check('العامل يرى أجهزته فقط', empSessions.length === 1 && empSessions[0].userName === 'عامل', empSessions);
  const empTry = await emp.post(`/auth/sessions/${encodeURIComponent(phs.id)}/revoke`);
  check('العامل لا يستطيع إنهاء جلسة المالك', empTry.status === 404, empTry.status);
  check('جلسة المالك على الموبايل ما زالت تعمل', (await phone.get('/dashboard')).status === 200);

  const loginAudit = await prisma.auditLog.findFirst({ where: { action: 'LOGIN', userId: { not: null } }, orderBy: { id: 'desc' } });
  check('سجل الدخول يحوي اسم الجهاز', /Android/.test(loginAudit?.details ?? ''), loginAudit?.details);

  console.log('\n■ إنهاء الجلسات');
  const phoneCookie = phone.cookie;
  const rv = await laptop.post(`/auth/sessions/${encodeURIComponent(phs.id)}/revoke`);
  check('المالك ينهي جلسة الموبايل من اللابتوب', rv.status === 200, rv.data);
  check('الموبايل يُرفض فورًا بعد الإنهاء', (await phone.get('/dashboard')).status === 401);
  check('اللابتوب ما زال يعمل', (await laptop.get('/dashboard')).status === 200);
  const revAudit = await prisma.auditLog.findFirst({ where: { action: 'SESSION_REVOKE' }, orderBy: { id: 'desc' } });
  check('إنهاء الجلسة مسجّل في سجل العمليات بجهاز المنفّذ', !!revAudit && /سطح المكتب/.test(revAudit.details ?? ''), revAudit?.details);

  const replay = client(ANDROID_UA);
  replay.cookie = phoneCookie;
  check('إعادة استخدام رمز جلسة مُنهاة مرفوضة', (await replay.get('/products')).status === 401);

  // رمز موقّع صحيح لكن بدون جلسة مسجّلة (مثل رموز الإصدارات القديمة) يُرفض
  const forged = client();
  forged.cookie = `nizem_session=${jwt.sign({ uid: 1 }, 'test-secret', { expiresIn: '1h' })}`;
  check('رمز قديم بدون جلسة مسجّلة مرفوض', (await forged.get('/products')).status === 401);
  const wrongUser = client();
  const lapPayload: any = jwt.decode(laptop.cookie.split('=')[1]);
  wrongUser.cookie = `nizem_session=${jwt.sign({ uid: 2, sid: lapPayload.sid }, 'test-secret', { expiresIn: '1h' })}`;
  check('رمز يخلط جلسة مستخدم بمستخدم آخر مرفوض', (await wrongUser.get('/products')).status === 401);

  // تسجيل الخروج يُنهي الجلسة في القاعدة وليس الكوكي فقط
  const tmp = client(ANDROID_UA);
  await tmp.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  const tmpCookie = tmp.cookie;
  check('تسجيل الخروج', (await tmp.post('/auth/logout')).status === 200);
  const tmp2 = client();
  tmp2.cookie = tmpCookie;
  check('الرمز بعد تسجيل الخروج لا يعمل', (await tmp2.get('/products')).status === 401);

  // تغيير كلمة المرور يخرج الأجهزة الأخرى
  const p2 = client(ANDROID_UA);
  await p2.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  check('تغيير كلمة مرور المالك من اللابتوب', (await laptop.post('/auth/change-password', { currentPassword: 'owner-pass', newPassword: 'owner-pass2' })).status === 200);
  check('الموبايل خرج تلقائيًا بعد تغيير كلمة المرور', (await p2.get('/products')).status === 401);
  check('اللابتوب (الذي غيّر الكلمة) ما زال يعمل', (await laptop.get('/products')).status === 200);

  // إيقاف حساب العامل يخرجه من كل الأجهزة
  const empUser = await prisma.user.findUniqueOrThrow({ where: { username: 'emp1' } });
  check('إيقاف حساب العامل', (await laptop.put(`/users/${empUser.id}`, { isActive: false })).status === 200);
  check('العامل خرج فورًا', (await emp.get('/products')).status === 401);
  await laptop.put(`/users/${empUser.id}`, { isActive: true });
  check('تسجيل الخروج من أجهزتي الأخرى', (await laptop.post('/auth/sessions/revoke-others')).status === 200);

  console.log('\n■ رفض الطلبات من مواقع أخرى (CSRF)');
  const evil = await laptop.post('/expense-categories', { name: 'هجوم' }, { origin: 'https://evil.example' });
  check('طلب من موقع آخر مرفوض', evil.status === 403 && evil.data.code === 'BAD_ORIGIN', evil);
  check('لم يُسجَّل شيء من الطلب المرفوض', (await prisma.expenseCategory.count({ where: { name: 'هجوم' } })) === 0);
  const cross = await laptop.post('/expense-categories', { name: 'هجوم2' }, { 'sec-fetch-site': 'cross-site' });
  check('طلب cross-site بدون Origin مرفوض', cross.status === 403);
  const same = await laptop.post('/expense-categories', { name: 'بند اختبار' }, { origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin' });
  check('طلب من نفس البرنامج مقبول', same.status === 200, same.data);
  check('القراءة (GET) من أي مكان لا تتأثر بالفحص', (await laptop.get('/products', { origin: 'https://evil.example' })).status === 200);

  console.log('\n■ ترويسات الأمان');
  const h = await fetch(`http://127.0.0.1:${port}/api/health`);
  const csp = h.headers.get('content-security-policy') ?? '';
  check('سياسة المحتوى تمنع السكربتات الخارجية', /script-src 'self'/.test(csp) && /object-src 'none'/.test(csp), csp);
  check('الكاميرا مسموحة لنفس الموقع فقط', /camera=\(self\)/.test(h.headers.get('permissions-policy') ?? ''));
  check('nosniff و منع التضمين', h.headers.get('x-content-type-options') === 'nosniff' && h.headers.get('x-frame-options') === 'SAMEORIGIN');
  check('ردود الـ API لا تُخزَّن', (h.headers.get('cache-control') ?? '').includes('no-store'));
  const big = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'x', password: 'y'.repeat(3 * 1024 * 1024) }) });
  check('رفض الطلبات الضخمة (أكبر من 2 ميجا)', big.status === 413, big.status);

  console.log('\n■ التحديث الحي (SSE)');
  const ownerLive = client(ANDROID_UA);
  await ownerLive.post('/auth/login', { username: 'owner1', password: 'owner-pass2' });
  const emp2 = client(ANDROID_UA);
  await emp2.post('/auth/login', { username: 'emp1', password: 'emp-pass1' });

  const listen = (cookie: string) => {
    const ctrl = new AbortController();
    const events: { event: string; data: any }[] = [];
    const ready = (async () => {
      const r = await fetch(`${base}/events`, { headers: { cookie }, signal: ctrl.signal });
      return r;
    })();
    const done = ready.then(async (r) => {
      if (r.status !== 200 || !r.body) return r.status;
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const ev = /^event: (.+)$/m.exec(block)?.[1];
            const data = /^data: (.+)$/m.exec(block)?.[1];
            if (ev) events.push({ event: ev, data: data ? JSON.parse(data) : null });
          }
        }
      } catch {
        /* أُغلق */
      }
      return 200;
    });
    return { events, ready, done, close: () => ctrl.abort() };
  };

  const anonEv = await fetch(`${base}/events`);
  check('قناة التحديث تتطلب تسجيل الدخول', anonEv.status === 401);
  const oL = listen(ownerLive.cookie);
  const eL = listen(emp2.cookie);
  check('المالك متصل بالقناة', (await oL.ready).status === 200);
  check('العامل متصل بالقناة', (await eL.ready).status === 200);
  await wait(150);
  check('رسالة ترحيب عند الاتصال', oL.events.some((e) => e.event === 'hello'));

  await laptop.post('/expense-categories', { name: 'بند حي' });
  await wait(250);
  const oCash = oL.events.find((e) => e.event === 'change' && e.data.topics.includes('cash'));
  check('المالك يُبلَّغ بتغيّر الخزينة/المصروفات', !!oCash, oL.events);
  check('العامل لا يُبلَّغ بحركات الخزينة', !eL.events.some((e) => e.event === 'change' && e.data.topics.includes('cash')), eL.events);
  check('الرسالة تحوي أسماء المواضيع فقط بلا بيانات', !!oCash && Object.keys(oCash.data).sort().join() === 'at,topics');

  const prod = await laptop.post('/products', { name: 'منتج حي', sellingPrice: 10, purchasePrice: 5 });
  await wait(250);
  check('إضافة منتج تُبلِّغ المالك والعامل (مخزون)', prod.status === 200 && oL.events.some((e) => e.data?.topics?.includes('stock')) && eL.events.some((e) => e.data?.topics?.includes('stock')), prod.data);
  const before = oL.events.length;
  await laptop.post('/expense-categories', { name: 'هجوم3' }, { origin: 'https://evil.example' });
  await laptop.post('/products', {}); // طلب فاشل (بيانات ناقصة)
  await wait(250);
  check('الطلبات المرفوضة أو الفاشلة لا تُرسل تحديثًا', oL.events.length === before, oL.events.slice(before));

  // إنهاء جلسة العامل يغلق قناته فورًا
  const empSess = ((await laptop.get('/auth/sessions')).data as any[]).find((s) => s.userName === 'عامل');
  await laptop.post(`/auth/sessions/${encodeURIComponent(empSess.id)}/revoke`);
  await Promise.race([eL.done, wait(1500)]);
  check('إنهاء الجلسة يغلق قناة التحديث ويبلّغ الجهاز', eL.events.some((e) => e.event === 'revoked'), eL.events.map((e) => e.event));
  oL.close();

  console.log('\n■ حد عدد الطلبات');
  let blocked = 0;
  for (let i = 0; i < 12; i++) {
    const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: `nobody${i}`, password: 'x' }) });
    if (r.status === 429) blocked++;
  }
  check('أكثر من 10 محاولات دخول في الدقيقة من نفس الجهاز تُوقف', blocked >= 1, blocked);
  check('الكاشير على نفس الجهاز لا يتأثر بحد الطلبات العام', (await laptop.get('/products')).status === 200);
} catch (e) {
  failures.push('استثناء غير متوقع');
  console.error(e);
} finally {
  server?.close();
  await prisma.$disconnect();
}

console.log(`\n${failures.length ? '✘' : '✔'} ${passed} فحص ناجح${failures.length ? ` — ${failures.length} فشل:\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
