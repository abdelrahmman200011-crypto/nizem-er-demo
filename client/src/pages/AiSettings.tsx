// الإعدادات ← الذكاء الاصطناعي: المزود (Gemini / Groq) والمفتاح والموديل — لقراءة فاتورة المندوب بالصورة
import { useEffect, useState } from 'react';
import { ApiError, post, put } from '../api';
import { Button, Card, cx, Field, Input, Select, Spinner, useFetch, useToast } from '../ui';

const INFO = {
  gemini: { name: 'Google Gemini', link: 'https://aistudio.google.com/apikey', note: 'الأدق غالبًا في الخط العربي المكتوب باليد. فيه حصة مجانية، وبعدها بالاستخدام.' },
  groq: { name: 'Groq', link: 'https://console.groq.com/keys', note: 'سريع جدًا ورخيص وفيه حصة مجانية. 3 صفحات بحد أقصى للفاتورة.' },
} as const;
type P = keyof typeof INFO;

export default function AiSettings() {
  const toast = useToast();
  const { data, reload, loading } = useFetch<any>('/ai/settings');
  const [provider, setProvider] = useState<P>('gemini');
  const [keys, setKeys] = useState<Record<P, string>>({ gemini: '', groq: '' });
  const [models, setModels] = useState<Record<P, string>>({ gemini: '', groq: '' });
  const [lists, setLists] = useState<Record<P, string[]>>({ gemini: [], groq: [] });
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return;
    setProvider(data.provider);
    setModels(data.models);
  }, [data]);

  const test = async (p: P) => {
    setBusy('test-' + p);
    try {
      const r = await post<any>('/ai/test', { provider: p, key: keys[p] || undefined });
      setLists((l) => ({ ...l, [p]: r.models }));
      setModels((m) => ({ ...m, [p]: r.models.includes(m[p]) ? m[p] : r.recommended }));
      toast.ok(`المفتاح شغال ✔ — ${r.models.length} موديل متاح، المقترح: ${r.recommended}`);
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : e);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('save');
    try {
      await put('/ai/settings', {
        provider,
        ...(keys.gemini ? { geminiKey: keys.gemini } : {}),
        ...(keys.groq ? { groqKey: keys.groq } : {}),
        geminiModel: models.gemini,
        groqModel: models.groq,
      });
      setKeys({ gemini: '', groq: '' });
      toast.ok('تم حفظ إعدادات الذكاء الاصطناعي');
      reload();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(null);
    }
  };
  const removeKey = async (p: P) => {
    if (!confirm(`حذف مفتاح ${INFO[p].name}؟`)) return;
    await put('/ai/settings', p === 'gemini' ? { geminiKey: null } : { groqKey: null }).then(reload, toast.err);
  };

  if (loading && !data) return <Spinner />;
  const used = (data?.usageThisMonth ?? []).filter((u: any) => u.status !== 'FAILED').reduce((a: number, u: any) => a + u.count, 0);
  return (
    <div className="grid lg:grid-cols-3 gap-5">
      <Card title="🤖 قراءة فاتورة المندوب بالذكاء الاصطناعي" className="lg:col-span-2" actions={<Button onClick={save} loading={busy === 'save'}>حفظ</Button>}>
        <div className="p-4 space-y-4">
          <p className="text-sm text-gray-600 leading-6">
            من الموبايل: صوّر ورقة المندوب، والذكاء الاصطناعي يقرا الأصناف والأعداد والأسعار، والبرنامج يطابقها بمنتجاتك ويحوّل الكرتونة لقطع. <b>انت بتراجع وتأكد — مفيش حاجة بتتسجل لوحدها.</b> الصورة بتتبعت للمزود اللي تختاره عشان تتقري (فيها أسعار الشراء والمورد، ومفيهاش بيانات زباينك). القراءة محتاجة نت على اللابتوب، والبيع والجرد شغالين من غير نت.
          </p>
          <Field label="المزود المستخدم">
            <div className="flex gap-2">
              {(Object.keys(INFO) as P[]).map((p) => (
                <button key={p} type="button" onClick={() => setProvider(p)} className={cx('flex-1 rounded-xl border-2 p-3 text-start cursor-pointer', provider === p ? 'border-brand-600 bg-brand-50' : 'border-gray-200')}>
                  <div className="font-bold">
                    {INFO[p].name} {data?.keys?.[p]?.set && <span className="text-xs text-brand-700">✔ مفتاح متسجل</span>}
                  </div>
                  <div className="text-xs text-gray-500 mt-0.5">{INFO[p].note}</div>
                </button>
              ))}
            </div>
          </Field>
          {(Object.keys(INFO) as P[]).map((p) => (
            <div key={p} className="rounded-xl border border-gray-200 p-3 space-y-2">
              <div className="font-bold text-sm">{INFO[p].name}</div>
              <div className="grid md:grid-cols-2 gap-3">
                <Field label="المفتاح (API Key)" hint={data?.keys?.[p]?.set ? `المتسجل: ${data.keys[p].hint} — اكتب جديد لتغييره` : 'مش متسجل'}>
                  <Input type="password" autoComplete="off" value={keys[p]} onChange={(e) => setKeys({ ...keys, [p]: e.target.value })} dir="ltr" placeholder="الصق المفتاح هنا" />
                </Field>
                <Field label="الموديل" hint={`الافتراضي: ${data?.defaults?.[p]}`}>
                  {lists[p].length ? (
                    <Select value={models[p]} onChange={(e) => setModels({ ...models, [p]: e.target.value })}>
                      {lists[p].map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input value={models[p]} onChange={(e) => setModels({ ...models, [p]: e.target.value })} dir="ltr" />
                  )}
                </Field>
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                <Button size="sm" variant="outline" onClick={() => test(p)} loading={busy === 'test-' + p} disabled={!keys[p] && !data?.keys?.[p]?.set}>
                  اختبار المفتاح وجلب الموديلات
                </Button>
                <a href={INFO[p].link} target="_blank" rel="noreferrer" className="text-sm text-brand-700 font-bold underline">
                  إزاي أعمل مفتاح؟
                </a>
                {data?.keys?.[p]?.set && (
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={() => removeKey(p)}>
                    حذف المفتاح
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Card title="الاستخدام هذا الشهر" className="h-fit">
        <div className="p-4 space-y-2 text-sm">
          <div className="text-3xl font-extrabold num">{used}</div>
          <div className="text-gray-500">فاتورة اتقرت بنجاح</div>
          {(data?.usageThisMonth ?? []).map((u: any, i: number) => (
            <div key={i} className="flex justify-between text-xs text-gray-600">
              <span>
                {u.provider ?? '—'} · {u.status === 'FAILED' ? 'فشلت' : u.status === 'USED' ? 'اتسجلت فاتورة' : u.status === 'DONE' ? 'اتقرت (ماتسجلتش)' : u.status}
              </span>
              <b className="num">{u.count}</b>
            </div>
          ))}
          <p className="text-xs text-gray-500 leading-5 pt-2">
            المفتاح بيتحفظ مشفر على اللابتوب بس — مش بيظهر في أي شاشة ولا بيروح للموبايل ولا في النسخة الاحتياطية. لو استرجعت نسخة على جهاز تاني هتحتاج تدخله تاني.
          </p>
        </div>
      </Card>
    </div>
  );
}
