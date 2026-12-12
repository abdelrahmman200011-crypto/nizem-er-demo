import { useEffect, useRef, useState } from 'react';
import { post, put } from '../api';
import { useAuth } from '../auth';
import RemoteAccess from './RemoteAccess';
import AiSettings from './AiSettings';
import { Badge, Button, Card, Check, Empty, ErrorBox, Field, fdt, Input, Modal, Money, PageHeader, Select, Spinner, Tabs, useFetch, usePrompt, useToast } from '../ui';

export default function SettingsPage() {
  const [tab, setTab] = useState<'general' | 'payments' | 'expenses' | 'backup' | 'remote' | 'ai'>(() => (new URLSearchParams(window.location.search).get('tab') as any) || 'general');
  return (
    <>
      <PageHeader title="الإعدادات والنسخ الاحتياطي" actions={<ResetTips />} />
      <Tabs tabs={[{ key: 'general', label: 'إعدادات المحل' }, { key: 'payments', label: 'طرق الدفع والخزائن' }, { key: 'expenses', label: 'أنواع المصروفات' }, { key: 'backup', label: 'النسخ الاحتياطي' }, { key: 'remote', label: '📱 الوصول من الموبايل' }, { key: 'ai', label: '🤖 الذكاء الاصطناعي' }]} value={tab} onChange={setTab} />
      {tab === 'general' && <General />}
      {tab === 'payments' && <Payments />}
      {tab === 'expenses' && <ExpenseCats />}
      {tab === 'backup' && <Backups />}
      {tab === 'remote' && <RemoteAccess />}
      {tab === 'ai' && <AiSettings />}
    </>
  );
}

function General() {
  const toast = useToast();
  const { refresh } = useAuth();
  const { data } = useFetch<Record<string, string>>('/settings');
  const [s, setS] = useState<Record<string, string>>({});
  useEffect(() => {
    if (data) setS(data);
  }, [data]);
  const set = (k: string) => (e: any) => setS({ ...s, [k]: e.target.value });
  const flag = (k: string) => (v: boolean) => setS({ ...s, [k]: String(v) });
  const save = async () => {
    try {
      await put('/settings', s);
      await refresh();
      toast.ok('تم حفظ الإعدادات');
    } catch (e) {
      toast.err(e);
    }
  };
  if (!data) return <Spinner />;
  return (
    <Card actions={<Button onClick={save}>حفظ</Button>} title="بيانات وإعدادات المحل">
      <div className="grid md:grid-cols-3 gap-4 p-4">
        <Field label="اسم المحل (يظهر على الفاتورة)"><Input value={s.shop_name ?? ''} onChange={set('shop_name')} /></Field>
        <Field label="الهاتف"><Input value={s.shop_phone ?? ''} onChange={set('shop_phone')} dir="ltr" /></Field>
        <Field label="العنوان"><Input value={s.shop_address ?? ''} onChange={set('shop_address')} /></Field>
        <Field label="تذييل الفاتورة"><Input value={s.receipt_footer ?? ''} onChange={set('receipt_footer')} /></Field>
        <Field label="عرض ورق الطابعة الحرارية (مم)"><Select value={s.receipt_width_mm} onChange={set('receipt_width_mm')}><option value="80">80 مم</option><option value="58">58 مم</option></Select></Field>
        <Field label="العملة"><Input value="الجنيه المصري (EGP)" disabled /></Field>
        <div className="rounded-xl border border-gray-200 p-3 space-y-2">
          <Check label="تفعيل ضريبة المبيعات" checked={s.tax_enabled === 'true'} onChange={flag('tax_enabled')} />
          <Field label="نسبة الضريبة %"><Input type="number" min="0" max="100" value={s.tax_rate ?? ''} onChange={set('tax_rate')} disabled={s.tax_enabled !== 'true'} /></Field>
          <p className="text-xs text-gray-500">فعّلها فقط إن كان المحل مسجلًا ضريبيًا.</p>
        </div>
        <div className="rounded-xl border border-gray-200 p-3 space-y-2">
          <Check label="السماح بالبيع بأكثر من المخزون للجميع" checked={s.allow_negative_stock === 'true'} onChange={flag('allow_negative_stock')} />
          <p className="text-xs text-gray-500">يُنصح بإبقائه مغلقًا، ومنح صلاحية «البيع بأكثر من المتاح» لأشخاص محددين بدلًا منه.</p>
        </div>
        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2">
          <Check label="📦 فتح الكرتونة لوحده وقت البيع" checked={s.auto_open_packs === 'true'} onChange={flag('auto_open_packs')} />
          <p className="text-xs text-gray-500">لو المحل خلص والصنف ليه كراتين في المخزن، الكاشير يفتح أقل حاجة تكفي (القطع الفكة الأول) ويسجلها نقل باسم اللي باع.</p>
        </div>
        <div className="rounded-xl border border-gray-200 p-3 space-y-2">
          <Field label="تنبيه انتهاء الصلاحية قبل (يوم)"><Input type="number" min="1" value={s.expiry_alert_days ?? ''} onChange={set('expiry_alert_days')} /></Field>
        </div>
      </div>
    </Card>
  );
}

function Payments() {
  const toast = useToast();
  const prompt = usePrompt();
  const { data: methods, reload } = useFetch<any[]>('/payment-methods?all=1');
  const { data: boxes, reload: reloadBoxes } = useFetch<any[]>('/cashboxes');
  const [nm, setNm] = useState({ name: '', code: '', cashboxId: '' });
  const add = async () => {
    try {
      await post('/payment-methods', { ...nm, cashboxId: Number(nm.cashboxId) });
      setNm({ name: '', code: '', cashboxId: '' });
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  const toggle = async (m: any) => {
    try {
      await put(`/payment-methods/${m.id}`, { name: m.name, cashboxId: m.cashboxId, isActive: !m.isActive });
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  const addBox = async () => {
    const name = await prompt({ title: 'خزينة / حساب جديد', input: 'الاسم (مثال: حساب البنك الأهلي)' });
    if (!name) return;
    await post('/cashboxes', { name, isCash: false }).then(reloadBoxes).catch(toast.err);
  };
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card title="طرق الدفع" >
        <table className="tbl">
          <thead><tr><th>الطريقة</th><th>تدخل إلى</th><th>الحالة</th><th /></tr></thead>
          <tbody>{methods?.map((m) => <tr key={m.id}><td>{m.name}</td><td>{m.cashbox.name}</td><td>{m.isActive ? <Badge tone="green">مفعّلة</Badge> : <Badge>موقوفة</Badge>}</td><td>{m.code !== 'cash' && <Button size="sm" variant="ghost" onClick={() => toggle(m)}>{m.isActive ? 'إيقاف' : 'تفعيل'}</Button>}</td></tr>)}</tbody>
        </table>
        <div className="flex flex-wrap gap-2 p-3 border-t border-gray-100">
          <Input placeholder="اسم الطريقة" value={nm.name} onChange={(e) => setNm({ ...nm, name: e.target.value })} className="!w-36" />
          <Input placeholder="كود إنجليزي" value={nm.code} onChange={(e) => setNm({ ...nm, code: e.target.value.toLowerCase() })} className="!w-28" dir="ltr" />
          <Select value={nm.cashboxId} onChange={(e) => setNm({ ...nm, cashboxId: e.target.value })} className="!w-48"><option value="">تدخل إلى...</option>{boxes?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
          <Button onClick={add} disabled={!nm.name || !nm.code || !nm.cashboxId}>إضافة</Button>
        </div>
      </Card>
      <Card title="الخزائن والحسابات" actions={<Button size="sm" variant="outline" onClick={addBox}>+ حساب</Button>}>
        <table className="tbl">
          <thead><tr><th>الاسم</th><th>النوع</th><th>الرصيد</th></tr></thead>
          <tbody>{boxes?.map((b) => <tr key={b.id}><td>{b.name}</td><td>{b.isCash ? 'نقدي (درج)' : 'بنك / محفظة'}</td><td><Money v={b.balance} /></td></tr>)}</tbody>
        </table>
        <p className="text-xs text-gray-500 p-3">لإدخال الرصيد الافتتاحي للخزينة استخدم «إيداع» من شاشة الخزينة.</p>
      </Card>
    </div>
  );
}

function ExpenseCats() {
  const toast = useToast();
  const { data, reload } = useFetch<any[]>('/expense-categories');
  const [name, setName] = useState('');
  const add = async () => {
    await post('/expense-categories', { name }).then(() => (setName(''), reload())).catch(toast.err);
  };
  return (
    <Card title="أنواع المصروفات">
      <div className="flex gap-2 p-3 border-b border-gray-100">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="نوع جديد" className="!w-64" />
        <Button onClick={add} disabled={name.trim().length < 2}>إضافة</Button>
      </div>
      <div className="flex flex-wrap gap-2 p-4">{data?.map((c) => <Badge key={c.id}>{c.name}</Badge>)}</div>
    </Card>
  );
}

function Backups() {
  const toast = useToast();
  const prompt = usePrompt();
  const { refresh } = useAuth();
  const { data, reload } = useFetch<any>('/backups');
  const { data: settings, reload: reloadSettings } = useFetch<Record<string, string>>('/settings');
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState<{ fileName?: string; data?: any; label: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const create = async () => {
    setBusy(true);
    try {
      const r = await post('/backups');
      toast.ok(`تم إنشاء النسخة ${r.fileName}`);
      reload();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };
  const saveSetting = async (k: string, v: string) => {
    await put('/settings', { [k]: v }).then(reloadSettings).catch(toast.err);
  };
  const onUpload = async (f: File | undefined) => {
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      setRestoring({ data: json, label: f.name });
    } catch {
      toast.err('الملف ليس نسخة احتياطية صالحة');
    }
  };
  const doRestore = async () => {
    const ok = await prompt({ title: 'تأكيد الاستعادة', message: 'سيتم استبدال كل بيانات النظام الحالية بمحتوى النسخة. تُؤخذ نسخة احتياطية تلقائية من الوضع الحالي قبل الاستعادة.', danger: true, confirmText: 'استعادة الآن' });
    if (ok === null || !restoring) return;
    setBusy(true);
    try {
      await post('/backups/restore', { fileName: restoring.fileName, data: restoring.data, confirm: 'RESTORE' });
      toast.ok('تمت الاستعادة بنجاح');
      setRestoring(null);
      await refresh();
      reload();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };
  const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;

  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <Card title="الإعدادات" className="h-fit">
        <div className="p-4 space-y-3">
          {settings && (
            <>
              <Check label="نسخ احتياطي تلقائي يومي" checked={settings.auto_backup_enabled === 'true'} onChange={(v) => saveSetting('auto_backup_enabled', String(v))} />
              <Field label="عدد النسخ المحتفظ بها"><Input type="number" min="3" defaultValue={settings.backup_retention} onBlur={(e) => saveSetting('backup_retention', e.target.value)} /></Field>
            </>
          )}
          <Button className="w-full" onClick={create} loading={busy}>💾 إنشاء نسخة الآن</Button>
          <Button className="w-full" variant="outline" onClick={() => fileRef.current?.click()}>⬆ استعادة من ملف</Button>
          <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={(e) => onUpload(e.target.files?.[0])} />
          <p className="text-xs text-gray-500 leading-6">
            نزّل نسخة دورية واحفظها خارج الخادم (فلاشة أو Google Drive). اختبر الاستعادة مرة كل شهر على نسخة تجريبية.
          </p>
        </div>
      </Card>
      <Card title="النسخ المحفوظة" className="lg:col-span-2">
        {!data ? <Spinner /> : !data.files.length ? <Empty>لا توجد نسخ بعد</Empty> : (
          <table className="tbl">
            <thead><tr><th>الملف</th><th>التاريخ</th><th>الحجم</th><th /></tr></thead>
            <tbody>
              {data.files.map((f: any) => (
                <tr key={f.fileName}>
                  <td className="num text-xs">{f.fileName}</td>
                  <td>{fdt(f.createdAt)}</td>
                  <td className="num">{kb(f.size)}</td>
                  <td className="whitespace-nowrap">
                    <a href={`/api/backups/${f.fileName}`} className="text-brand-700 text-sm font-semibold px-2">تنزيل</a>
                    <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setRestoring({ fileName: f.fileName, label: f.fileName })}>استعادة</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data?.logs?.some((l: any) => l.status === 'FAILED') && (
          <div className="p-3"><ErrorBox>آخر محاولات فاشلة: {data.logs.filter((l: any) => l.status === 'FAILED').slice(0, 3).map((l: any) => `${fdt(l.backupDate)} — ${l.message}`).join(' | ')}</ErrorBox></div>
        )}
      </Card>
      <Modal open={!!restoring} onClose={() => setRestoring(null)} title="استعادة نسخة احتياطية" size="sm" footer={<Button variant="danger" onClick={doRestore} loading={busy}>متابعة</Button>}>
        <p>الملف: <b className="num">{restoring?.label}</b></p>
        <p className="text-sm text-red-600 mt-2">تحذير: ستُستبدل كل البيانات الحالية.</p>
      </Modal>
    </div>
  );
}

/** إعادة عرض كل الشروحات (لموظف جديد على نفس الحساب مثلًا) */
function ResetTips() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  return (
    <Button
      variant="ghost"
      onClick={async () => {
        try {
          await post('/auth/tips/reset');
          if (user) setUser({ ...user, seenTips: [] });
          toast.ok('الشروحات هتظهر تاني في كل الشاشات');
        } catch (e) {
          toast.err(e);
        }
      }}
    >
      💡 إعادة عرض الشروحات
    </Button>
  );
}
