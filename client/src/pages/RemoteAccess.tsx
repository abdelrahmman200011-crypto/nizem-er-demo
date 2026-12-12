// الإعدادات ← الوصول من الموبايل: خطوات Tailscale بالترتيب مع حالة كل خطوة، ثم الرابط ورمز QR للموبايل.
// وضعين: «رابط مفتوح» (Funnel — أي موبايل من المتصفح، من غير تطبيق ولا إيميل) أو «أجهزتي بس» (Tailscale على كل موبايل).
import { useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { ApiError, post } from '../api';
import { Button, Card, cx, Spinner, useFetch, useToast } from '../ui';
import { openWhatsApp } from '../whatsapp';

const LINKS = {
  windows: 'https://tailscale.com/download/windows',
  android: 'https://play.google.com/store/apps/details?id=com.tailscale.ipn',
  iphone: 'https://apps.apple.com/app/tailscale/id1470499037',
  dns: 'https://login.tailscale.com/admin/dns',
  users: 'https://login.tailscale.com/admin/users',
};

/** رمز QR كـ SVG مرسوم من المصفوفة مباشرة (بدون HTML خارجي) */
export function QR({ text, size = 200 }: { text: string; size?: number }) {
  const cells = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    const rects: string[] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) rects.push(`M${c + 2},${r + 2}h1v1h-1z`);
    return { n: n + 4, d: rects.join('') };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${cells.n} ${cells.n}`} width={size} height={size} shapeRendering="crispEdges" role="img" aria-label={`رمز QR: ${text}`} className="bg-white rounded-xl">
      <rect width={cells.n} height={cells.n} fill="#fff" />
      <path d={cells.d} fill="#064E3B" />
    </svg>
  );
}

function Step({ n, done, title, children, current }: { n: number; done: boolean; title: string; children?: React.ReactNode; current?: boolean }) {
  return (
    <li className={cx('flex gap-3 p-3 rounded-xl', current && 'bg-amber-50 border border-amber-200')}>
      <span className={cx('w-8 h-8 shrink-0 rounded-full flex items-center justify-center font-extrabold', done ? 'bg-brand-600 text-white' : current ? 'bg-amber-500 text-white' : 'bg-gray-200 text-gray-500')}>{done ? '✓' : n}</span>
      <div className="min-w-0 text-sm leading-6">
        <div className={cx('font-bold', done ? 'text-gray-500' : 'text-gray-900')}>{title}</div>
        {!done && children}
      </div>
    </li>
  );
}

export default function RemoteAccess() {
  const toast = useToast();
  const { data: s, loading, reload, error } = useFetch<any>('/remote/status');
  const [busy, setBusy] = useState(false);
  const [consentUrl, setConsentUrl] = useState<string | null>(null);

  const act = async (path: 'enable' | 'disable', mode: 'public' | 'private' = 'public') => {
    if (path === 'disable' && !confirm('إيقاف الوصول من الموبايل؟ الموبايلات لن تفتح البرنامج حتى تفعّله مرة أخرى.')) return;
    if (path === 'enable' && mode === 'public' && !confirm('الرابط هيتفتح من أي موبايل من المتصفح، من غير تطبيق.\n\nأي حد يعرف الرابط هيشوف شاشة الدخول بس — ومحدش يدخل غير باسم المستخدم وكلمة السر.\nتأكد إن كلمات السر قوية (8 حروف وأرقام على الأقل، ومش سهلة زي 123456).\n\nتشغيل الرابط المفتوح؟')) return;
    setBusy(true);
    setConsentUrl(null);
    try {
      await post(`/remote/${path}`, path === 'enable' ? { mode } : undefined);
      toast.ok(path === 'disable' ? 'تم إيقاف الوصول من الموبايل' : mode === 'public' ? 'الرابط المفتوح شغال — افتحه من أي موبايل' : 'تم تفعيل الوصول لأجهزة حسابك بس');
      await reload();
    } catch (e) {
      if (e instanceof ApiError && e.data?.consentUrl) setConsentUrl(e.data.consentUrl);
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !s) return <Spinner />;
  if (error) return <Card><div className="p-4 text-red-600">{error}</div></Card>;
  const step = !s.installed ? 1 : !s.running ? 2 : !s.httpsAvailable ? 3 : !s.serveActive ? 4 : 5;

  return (
    <div className="grid lg:grid-cols-5 gap-5">
      <Card title="📱 الوصول من الموبايل من أي مكان" className="lg:col-span-3" actions={<Button size="sm" variant="outline" onClick={reload} loading={loading}>↻ تحديث الحالة</Button>}>
        <div className="p-4 space-y-3">
          <p className="text-sm text-gray-600 leading-6">
            نستخدم <b>Tailscale</b> (مجاني) على <b>لابتوب المحل بس</b>. بعد كده تختار: <b>رابط مفتوح</b> يفتح من أي موبايل من المتصفح على طول (من غير تطبيق ولا إيميل على الموبايل)، أو <b>أجهزتي بس</b> (لازم Tailscale على كل موبايل بنفس الحساب). في الحالتين الرابط https آمن، ومحدش يدخل البرنامج غير بالاسم وكلمة السر.
          </p>
          <ol className="space-y-2">
            <Step n={1} done={s.installed} current={step === 1} title="ثبّت Tailscale على لابتوب المحل">
              <a href={LINKS.windows} target="_blank" rel="noreferrer" className="text-brand-700 font-bold underline">تحميل Tailscale لويندوز</a> ثم ثبّته واضغط «تحديث الحالة».
            </Step>
            <Step n={2} done={s.running} current={step === 2} title="سجّل الدخول في Tailscale">
              افتح أيقونة Tailscale بجانب الساعة واختر Log in (بحساب Google أو Microsoft). هذا الحساب هو «مفتاح» الوصول — احتفظ به لنفسك.
              {s.backendState && <div className="text-xs text-gray-500">الحالة الآن: {s.backendState}</div>}
              {s.needsLoginUrl && (
                <div>
                  <a href={s.needsLoginUrl} target="_blank" rel="noreferrer" className="text-brand-700 font-bold underline">إكمال تسجيل الدخول</a>
                </div>
              )}
            </Step>
            <Step n={3} done={s.httpsAvailable} current={step === 3} title="فعّل HTTPS لشبكتك (مرة واحدة)">
              من <a href={LINKS.dns} target="_blank" rel="noreferrer" className="text-brand-700 font-bold underline">لوحة Tailscale ← DNS</a>: تأكد أن MagicDNS مفعّل، ثم اضغط Enable HTTPS.
            </Step>
            <Step n={4} done={s.serveActive} current={step === 4} title="فعّل الوصول من الموبايل لهذا البرنامج">
              {s.local ? (
                <div className="mt-2 space-y-2">
                  <div className="grid sm:grid-cols-2 gap-2">
                    <button type="button" onClick={() => act('enable', 'public')} disabled={busy || step < 4} className="text-start rounded-xl border-2 border-brand-500 bg-brand-50 p-3 hover:bg-brand-100 disabled:opacity-50 cursor-pointer" data-remote-public>
                      <div className="font-extrabold text-brand-800">🌍 رابط مفتوح (الأسهل)</div>
                      <div className="text-xs text-gray-600 leading-5">أي موبايل يفتحه من المتصفح على طول — من غير تطبيق ولا إيميل. الدخول بالاسم وكلمة السر.</div>
                    </button>
                    <button type="button" onClick={() => act('enable', 'private')} disabled={busy || step < 4} className="text-start rounded-xl border-2 border-gray-200 bg-white p-3 hover:bg-gray-50 disabled:opacity-50 cursor-pointer" data-remote-private>
                      <div className="font-extrabold text-gray-800">🔒 أجهزتي بس</div>
                      <div className="text-xs text-gray-600 leading-5">لازم تطبيق Tailscale على كل موبايل بنفس الحساب. أقفل، بس أتعب.</div>
                    </button>
                  </div>
                  {s.servePort && s.servePort !== s.appPort && <div className="text-xs text-amber-700 mt-1">مفعّل على منفذ قديم ({s.servePort}) — اضغط تفعيل لتحديثه.</div>}
                  {consentUrl && (
                    <div className="text-xs mt-2">
                      <a href={consentUrl} target="_blank" rel="noreferrer" className="text-brand-700 font-bold underline">
                        افتح الرابط ده ووافق
                      </a>{' '}
                      ثم اضغط تفعيل مرة أخرى.
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-xs text-gray-500">يتم من برنامج المحل على اللابتوب.</div>
              )}
            </Step>
            <Step n={5} done={false} current={step === 5} title="على الموبايل">
              {s.publicOn ? (
                <ul className="list-disc ps-5 text-gray-700">
                  <li>امسح رمز QR بكاميرا الموبايل، أو ابعت الرابط على واتساب — <b>مش محتاج تطبيق ولا إيميل</b>.</li>
                  <li>كل واحد يدخل باسمه وكلمة السر بتوعه في Nizem ER (المالك، العامل…) ويختار «تذكرني».</li>
                  <li>من «المزيد ← ثبّت التطبيق» يظهر كأيقونة على الشاشة الرئيسية.</li>
                  <li>لو حد ساب الشغل: غيّر كلمة السر بتاعته أو اقفل حسابه من «المستخدمون والصلاحيات».</li>
                </ul>
              ) : (
              <ul className="list-disc ps-5 text-gray-700">
                <li>
                  ثبّت Tailscale (<a href={LINKS.android} target="_blank" rel="noreferrer" className="text-brand-700 underline">أندرويد</a> · <a href={LINKS.iphone} target="_blank" rel="noreferrer" className="text-brand-700 underline">آيفون</a>) وسجّل الدخول <b>بنفس الحساب</b>.
                </li>
                <li>امسح رمز QR أو افتح الرابط في Chrome، وسجّل الدخول بحسابك في Nizem ER واختر «تذكرني».</li>
                <li>من «المزيد ← ثبّت التطبيق» يظهر كأيقونة على الشاشة الرئيسية.</li>
                <li>
                  موبايل العامل: ادعُه من <a href={LINKS.users} target="_blank" rel="noreferrer" className="text-brand-700 underline">لوحة Tailscale ← Users</a> — ويدخل Nizem ER بحسابه هو (صلاحيات العامل).
                </li>
              </ul>
              )}
            </Step>
          </ol>
          {s.publicOn && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm p-3 leading-6" data-remote-public-note>
              🌍 <b>الرابط مفتوح:</b> أي موبايل يفتحه، ومحدش يدخل غير بالاسم وكلمة السر. خلّي كلمات السر قوية. ولو حصلت محاولات دخول غلط كتير، البرنامج بيوقفها لوحده وبيبعت لك تنبيه.
              {s.local && (
                <button type="button" onClick={() => act('enable', 'private')} disabled={busy} className="block mt-1 text-brand-700 font-bold underline cursor-pointer">
                  🔒 خليه لأجهزتي بس
                </button>
              )}
            </div>
          )}
          {s.serveActive && !s.publicOn && s.local && (
            <button type="button" onClick={() => act('enable', 'public')} disabled={busy} className="text-sm text-brand-700 font-bold underline cursor-pointer">
              🌍 خليه رابط مفتوح (من غير تطبيق على الموبايل)
            </button>
          )}
          {s.error && <div className="rounded-xl bg-amber-50 text-amber-800 text-xs p-3 whitespace-pre-wrap" dir="auto">{s.error}</div>}
        </div>
      </Card>

      <Card title="رابط المحل للموبايل" className="lg:col-span-2 h-fit">
        <div className="p-4 text-center space-y-3">
          {s.url ? (
            <>
              <div className="flex justify-center">
                <QR text={`${s.url}/m`} size={220} />
              </div>
              <div className="font-bold num break-all" dir="ltr">
                {s.url}/m
              </div>
              <div className="flex gap-2 justify-center">
                <Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(`${s.url}/m`).then(() => toast.ok('تم نسخ الرابط'))}>
                  نسخ الرابط
                </Button>
                {s.publicOn && (
                  <Button size="sm" variant="outline" className="!border-green-500 !text-green-700" onClick={() => openWhatsApp('', `رابط برنامج المحل على الموبايل:\n${s.url}/m\n\nادخل باسمك وكلمة السر بتوعك.`)}>
                    📲 ابعته واتساب
                  </Button>
                )}
                {s.local && (
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={() => act('disable')} loading={busy}>
                    إيقاف الوصول
                  </Button>
                )}
              </div>
              <p className="text-xs text-gray-500 leading-5">
                {s.publicOn ? '🌍 يفتح من أي موبايل من المتصفح' : '🔒 يفتح على أجهزة حساب Tailscale بتاعك بس'} — طول ما لابتوب المحل شغّال وبرنامج Nizem ER مفتوح.
              </p>
            </>
          ) : (
            <div className="text-sm text-gray-500 py-8">يظهر الرابط ورمز QR هنا بعد إكمال الخطوات.</div>
          )}
        </div>
      </Card>
    </div>
  );
}
