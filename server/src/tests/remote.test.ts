// اختبار المرحلة 5 (الوصول من خارج المحل عبر Tailscale): قراءة حالة Tailscale، التفعيل والإيقاف من جهاز المحل فقط،
// ثم تشغيل التطبيق كاملًا عبر بروكسي يحاكي «tailscale serve» (https + X-Forwarded-*) لاختبار الدخول والبيع والتحديث الحي
// وحد الطلبات بعنوان الموبايل الحقيقي. لا يحتاج Tailscale حقيقي ولا يلمس بيانات المحل.
//   npm run test:remote
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';

const DB = path.resolve('prisma/data/test-remote.db');
process.env.DATABASE_URL = 'file:' + DB.split(path.sep).join('/');
process.env.IMAGES_DIR = path.resolve('data/test-remote/product-images');
process.env.BACKUP_DIR = path.resolve('data/test-remote/backups');
process.env.TZ = 'Africa/Cairo';
process.env.JWT_SECRET = 'test-secret';
for (const f of fs.readdirSync(path.dirname(DB)).filter((f) => f.startsWith('test-remote.db'))) fs.rmSync(path.join(path.dirname(DB), f), { force: true });
fs.rmSync(path.resolve('data/test-remote'), { recursive: true, force: true });
const STATE = path.join(os.tmpdir(), `fake-ts-${process.pid}.json`);
fs.rmSync(STATE, { force: true });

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
const DNS = 'nizem-laptop.tail1234.ts.net';

let server: any;
let proxy: any;
try {
  const sql = execSync('npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script', { encoding: 'utf8' });
  await initSchemaIfNeeded(sql);
  await runMigrations(() => undefined);
  await seedBase();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const port = (server.address() as any).port;
  process.env.NIZEM_PORT = String(port);
  const local = `http://127.0.0.1:${port}/api`;

  // بروكسي يحاكي tailscale serve: يحتفظ بـ Host الأصلي ويضيف X-Forwarded-* وعنوان الموبايل الحقيقي
  let phoneIp = '100.101.102.103';
  proxy = http
    .createServer((req, res) => {
      const headers = { ...req.headers, host: DNS, 'x-forwarded-for': phoneIp, 'x-forwarded-proto': 'https', 'x-forwarded-host': DNS, 'tailscale-user-login': 'owner@example.com' };
      const up = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      up.on('error', () => res.destroy());
      req.pipe(up);
      res.on('close', () => up.destroy());
    })
    .listen(0, '127.0.0.1');
  await new Promise((r) => proxy.once('listening', r));
  const remote = `http://127.0.0.1:${proxy.address().port}/api`;

  function client(base: string, extra: Record<string, string> = {}) {
    let cookie = '';
    let lastSetCookie = '';
    const call = async (method: string, url: string, body?: unknown, h: Record<string, string> = {}) => {
      const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie, ...extra, ...h }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = r.headers.get('set-cookie');
      if (sc) {
        lastSetCookie = sc;
        cookie = sc.split(';')[0];
      }
      const text = await r.text();
      let data: any = {};
      try {
        data = JSON.parse(text);
      } catch {
        /* */
      }
      return { status: r.status, data };
    };
    return { get: (u: string) => call('GET', u), post: (u: string, b?: unknown, h?: Record<string, string>) => call('POST', u, b ?? {}, h), get setCookie() { return lastSetCookie; }, get cookie() { return cookie; } };
  }

  const owner = client(local);
  await owner.post('/setup', { shopName: 'اختبار الوصول', ownerName: 'المالك', ownerUsername: 'owner1', ownerPassword: 'owner-pass', employeeName: 'العامل', employeeUsername: 'emp1', employeePassword: 'emp-pass1' });
  await prisma.user.updateMany({ data: { mustChangePassword: false } });
  await owner.post('/auth/login', { username: 'owner1', password: 'owner-pass' });
  const emp = client(local);
  await emp.post('/auth/login', { username: 'emp1', password: 'emp-pass1' });

  console.log('\n■ حالة Tailscale على لابتوب المحل');
  process.env.TAILSCALE_CLI = 'none'; // لا نلمس Tailscale الحقيقي على الجهاز
  const s0 = (await owner.get('/remote/status')).data;
  check('بدون Tailscale: «غير مثبت» بدل خطأ', s0.installed === false && s0.local === true, s0);
  check('العامل ممنوع من إعدادات الوصول', (await emp.get('/remote/status')).status === 403);

  process.env.TAILSCALE_CLI = process.execPath;
  process.env.TAILSCALE_CLI_PREFIX = path.resolve('src/tests/fixtures/fake-tailscale.cjs');
  process.env.FAKE_TS_STATE = STATE;
  process.env.FAKE_TS_MODE = 'needs-login';
  const s1 = (await owner.get('/remote/status')).data;
  check('مثبت لكن يحتاج تسجيل دخول + رابط الدخول', s1.installed && !s1.running && s1.backendState === 'NeedsLogin' && s1.needsLoginUrl?.startsWith('https://login.tailscale.com/'), s1);

  process.env.FAKE_TS_MODE = 'no-https';
  const s2 = (await owner.get('/remote/status')).data;
  check('مسجل الدخول لكن HTTPS غير مفعّل', s2.running && !s2.httpsAvailable && s2.dnsName === DNS, s2);
  const e1 = await owner.post('/remote/enable');
  check('التفعيل بدون HTTPS → رسالة مع رابط الموافقة', e1.status === 409 && e1.data.data?.consentUrl === 'https://login.tailscale.com/f/serve?node=n123', e1.data);

  process.env.FAKE_TS_MODE = 'ok';
  const e2 = await owner.post('/remote/enable');
  check('تفعيل الوصول من الموبايل', e2.status === 200 && e2.data.status.serveActive === true && e2.data.status.url === `https://${DNS}`, e2.data);
  const calls: string[][] = JSON.parse(fs.readFileSync(STATE, 'utf8')).calls;
  const serveCall = calls.find((c) => c[0] === 'serve' && c.includes('--bg'))!;
  check('يوجّه https:443 إلى البرنامج على 127.0.0.1 فقط', serveCall.includes('--https=443') && serveCall.at(-1) === `http://127.0.0.1:${port}`, serveCall);
  check('وضع «أجهزتي بس» ما بيستخدمش Funnel', !calls.flat().some((a) => /funnel/i.test(a)));
  const audits = await prisma.auditLog.findMany({ where: { action: { in: ['REMOTE_ENABLE'] } } });
  check('التفعيل مسجل في سجل العمليات (الفاشل والناجح)', audits.length === 2);

  process.env.NIZEM_PORT = '47999';
  check('لو تغيّر منفذ البرنامج: يظهر أن الإعداد قديم', (await owner.get('/remote/status')).data.serveActive === false && (await owner.get('/remote/status')).data.servePort === port);
  process.env.NIZEM_PORT = String(port);

  process.env.FAKE_TS_MODE = 'funnel';
  check('الحالة بتعرف لو Funnel مفعّل', (await owner.get('/remote/status')).data.funnelOn === true);
  process.env.FAKE_TS_MODE = 'ok';

  console.log('\n■ الرابط المفتوح (Funnel) — من غير تطبيق على الموبايل');
  process.env.FAKE_TS_MODE = 'no-funnel';
  const f0 = await owner.post('/remote/enable', { mode: 'public' });
  check('Funnel محتاج موافقة → رسالة مع رابط الموافقة', f0.status === 409 && f0.data.data?.consentUrl === 'https://login.tailscale.com/f/funnel?node=n123' && /Funnel/.test(f0.data.error), f0.data);
  process.env.FAKE_TS_MODE = 'ok';
  const f1 = await owner.post('/remote/enable', { mode: 'public' });
  check('تشغيل الرابط المفتوح', f1.status === 200 && f1.data.status.publicOn === true && f1.data.status.funnelOn === true && f1.data.status.url === `https://${DNS}`, f1.data);
  const calls2: string[][] = JSON.parse(fs.readFileSync(STATE, 'utf8')).calls;
  const fc = calls2.find((c) => c[0] === 'funnel' && c.includes('--bg'))!;
  check('Funnel بيوجّه https:443 للبرنامج على 127.0.0.1 بس', !!fc && fc.includes('--https=443') && fc.at(-1) === `http://127.0.0.1:${port}`, fc);
  const f2 = await owner.post('/remote/enable', { mode: 'private' });
  const calls3: string[][] = JSON.parse(fs.readFileSync(STATE, 'utf8')).calls;
  check('الرجوع لـ «أجهزتي بس» بيقفل Funnel الأول', f2.status === 200 && f2.data.status.publicOn === false && f2.data.status.serveActive === true && calls3.some((c) => c[0] === 'funnel' && c.includes('off')), f2.data);
  check('العامل ما يقدرش يفتح الرابط للعامة', (await emp.post('/remote/enable', { mode: 'public' })).status === 403);
  await owner.post('/remote/enable', { mode: 'public' });
  const fa = await prisma.auditLog.findFirst({ where: { action: 'REMOTE_ENABLE' }, orderBy: { id: 'desc' } });
  check('سجل العمليات بيسجّل الوضع', JSON.parse(fa?.details ?? '{}').mode === 'public', fa?.details);

  console.log('\n■ الموبايل عبر Tailscale (https://…ts.net)');
  const phone = client(remote);
  const login = await phone.post('/auth/login', { username: 'owner1', password: 'owner-pass', remember: true }, { origin: `https://${DNS}`, 'sec-fetch-site': 'same-origin' });
  check('الدخول من الموبايل عبر Tailscale', login.status === 200, login.data);
  check('كوكي الجلسة آمن (Secure + HttpOnly + SameSite)', /;\s*Secure/i.test(phone.setCookie) && /HttpOnly/i.test(phone.setCookie) && /SameSite=Lax/i.test(phone.setCookie), phone.setCookie);
  const ses = (await owner.get('/auth/sessions')).data as any[];
  check('الجلسة مسجلة بعنوان الموبايل الحقيقي (وليس 127.0.0.1)', ses.some((x) => x.ip === phoneIp), ses.map((x) => x.ip));
  check('لوحة الموبايل تعمل عبر Tailscale', (await phone.get('/mobile/overview')).data.limited === false);
  const pm = ((await phone.get('/payment-methods')).data as any[]).find((p) => p.code === 'cash').id;
  const pid = (await owner.post('/products', { name: 'منتج عبر الشبكة', sellingPrice: 10, purchasePrice: 6, openingQty: 5 })).data.id;
  const sale = await phone.post('/sales', { clientRef: 'phone-1', items: [{ productId: pid, quantity: 1 }], payments: [{ paymentMethodId: pm, amount: 10 }] }, { origin: `https://${DNS}`, 'sec-fetch-site': 'same-origin' });
  check('عملية تعديل (بيع) من الموبايل مقبولة عبر البروكسي', sale.status === 200, sale.data);
  const again = await phone.post('/sales', { clientRef: 'phone-1', items: [{ productId: pid, quantity: 1 }], payments: [{ paymentMethodId: pm, amount: 10 }] }, { origin: `https://${DNS}` });
  check('إعادة الإرسال بعد انقطاع النت لا تكرر البيع', again.data.duplicate === true && (await prisma.product.findUniqueOrThrow({ where: { id: pid } })).stockQty === 4);
  const evil = await phone.post('/expense-categories', { name: 'x' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
  check('طلب من موقع آخر عبر الموبايل مرفوض', evil.status === 403);
  check('تفعيل/إيقاف الوصول من الموبايل نفسه ممنوع', (await phone.post('/remote/disable', {}, { 'sec-fetch-site': 'same-origin' })).status === 403);
  const st = (await phone.get('/remote/status')).data;
  check('الموبايل يرى الحالة لكن ليس كجهاز المحل', st.serveActive === true && st.local === false);
  const actAudit = await prisma.auditLog.findFirst({ where: { action: 'CREATE', entityType: 'sale' }, orderBy: { id: 'desc' } });
  check('سجل العمليات: البيع بعنوان الموبايل', JSON.parse(actAudit?.details ?? '{}').ip === phoneIp, actAudit?.details);

  console.log('\n■ التحديث الحي عبر Tailscale');
  const ctrl = new AbortController();
  const r = await fetch(`${remote}/events`, { headers: { cookie: phone.cookie }, signal: ctrl.signal });
  check('قناة التحديث الحي تفتح عبر البروكسي', r.status === 200 && (r.headers.get('content-type') ?? '').includes('text/event-stream'));
  const reader = r.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const got = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return false;
      buf += dec.decode(value);
      if (buf.includes('event: change')) return true;
    }
  })();
  await new Promise((res) => setTimeout(res, 200));
  await owner.post('/sales', { items: [{ productId: pid, quantity: 1 }], payments: [{ paymentMethodId: pm, amount: 10 }] });
  check('بيع على اللابتوب يصل للموبايل لحظيًا', await Promise.race([got, new Promise<boolean>((res) => setTimeout(() => res(false), 3000))]));
  ctrl.abort();

  console.log('\n■ حد الطلبات بعنوان كل موبايل');
  phoneIp = '100.64.0.77';
  let blocked = 0;
  for (let i = 0; i < 12; i++) if ((await fetch(`${remote}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'x' + i, password: 'y' }) })).status === 429) blocked++;
  check('محاولات دخول كثيرة من موبايل واحد تُوقف', blocked >= 1, blocked);
  phoneIp = '100.64.0.78';
  check('موبايل آخر لا يتأثر', (await fetch(`${remote}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'owner1', password: 'owner-pass' }) })).status === 200);
  check('واللابتوب في المحل لا يتأثر', (await owner.get('/products')).status === 200);

  console.log('\n■ الحماية من التخمين على الرابط المفتوح');
  const tryLogin = (ip: string, password: string) => {
    phoneIp = ip;
    return fetch(`${remote}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'owner1', password }) }).then((r) => r.status);
  };
  for (let i = 0; i < 5; i++) await tryLogin('203.0.113.5', 'wrong' + i);
  check('5 محاولات غلط من جهاز غريب → الجهاز ده يتوقف', (await tryLogin('203.0.113.5', 'owner-pass')) === 429);
  check('…بس صاحب المحل من موبايله يدخل عادي (الغريب ما يقدرش يقفل عليه)', (await tryLogin('100.64.0.90', 'owner-pass')) === 200);
  const notesBefore = await prisma.notification.count({ where: { type: 'SECURITY' } });
  for (let n = 0; n < 5; n++) for (let i = 0; i < 5; i++) await tryLogin(`198.51.100.${n + 1}`, 'x' + i);
  check('تخمين من أجهزة كتير على نفس الاسم → الدخول من بره يتوقف 15 دقيقة', (await tryLogin('198.51.100.99', 'owner-pass')) === 429);
  check('…واللابتوب في المحل يدخل عادي', (await owner.post('/auth/login', { username: 'owner1', password: 'owner-pass' })).status === 200);
  check('تنبيه لصاحب المحل بالمحاولات الكتير (مرة واحدة بس في الساعة)', notesBefore === 1 && (await prisma.notification.count({ where: { type: 'SECURITY' } })) === 1, notesBefore);

  console.log('\n■ الإيقاف');
  const off = await owner.post('/remote/disable');
  check('إيقاف الوصول من برنامج المحل', off.status === 200 && off.data.status.serveActive === false && off.data.status.url === null, off.data);
} catch (e) {
  failures.push('استثناء غير متوقع');
  console.error(e);
} finally {
  server?.close();
  proxy?.close();
  await prisma.$disconnect();
  fs.rmSync(STATE, { force: true });
}

console.log(`\n${failures.length ? '✘' : '✔'} ${passed} فحص ناجح${failures.length ? ` — ${failures.length} فشل:\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
