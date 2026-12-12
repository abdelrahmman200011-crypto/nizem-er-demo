import { FormEvent, useState } from 'react';
import { post } from '../api';
import { useAuth } from '../auth';
import { Button, ErrorBox, Field, Input } from '../ui';
import { BRAND, COPYRIGHT } from '../brand';

/** يظهر مرة واحدة فقط عند أول تشغيل للبرنامج (لا يوجد أي مستخدم بعد) */
export default function Setup({ onDone }: { onDone: () => void }) {
  const { refresh } = useAuth();
  const [f, setF] = useState({ shopName: '', ownerName: '', ownerUsername: 'owner', ownerPassword: '', ownerPassword2: '', employeeName: 'العامل', employeeUsername: 'cashier', employeePassword: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    if (f.ownerPassword !== f.ownerPassword2) return setErr('كلمتا مرور المالك غير متطابقتين');
    setBusy(true);
    try {
      await post('/setup', {
        shopName: f.shopName,
        ownerName: f.ownerName,
        ownerUsername: f.ownerUsername.trim(),
        ownerPassword: f.ownerPassword,
        employeeName: f.employeeName,
        employeeUsername: f.employeeUsername.trim(),
        employeePassword: f.employeePassword,
      });
      await refresh();
      onDone();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-brand-900 via-brand-800 to-brand-700 p-4">
      <form onSubmit={submit} className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl p-7 space-y-5">
        <div className="flex items-center gap-3">
          <img src="/logo.svg" alt="Nizem ER" className="w-16 h-16" draggable={false} />
          <div>
            <h1 className="text-2xl font-extrabold">مرحبًا بك في Nizem ER</h1>
            <p className="text-gray-500 text-sm">إعداد البرنامج لأول مرة — يستغرق دقيقة واحدة</p>
          </div>
        </div>

        <Field label="اسم المحل (يظهر على الفواتير)" required>
          <Input autoFocus value={f.shopName} onChange={set('shopName')} placeholder="مثال: منظفات النور" />
        </Field>

        <fieldset className="rounded-xl border border-gray-200 p-4 grid md:grid-cols-2 gap-3">
          <legend className="px-2 font-bold text-brand-800">حساب صاحب المحل (صلاحيات كاملة)</legend>
          <Field label="الاسم" required><Input value={f.ownerName} onChange={set('ownerName')} /></Field>
          <Field label="اسم المستخدم" hint="حروف إنجليزية وأرقام" required><Input value={f.ownerUsername} onChange={set('ownerUsername')} dir="ltr" /></Field>
          <Field label="كلمة المرور" hint="6 أحرف على الأقل" required><Input type="password" value={f.ownerPassword} onChange={set('ownerPassword')} dir="ltr" autoComplete="new-password" /></Field>
          <Field label="تأكيد كلمة المرور" required><Input type="password" value={f.ownerPassword2} onChange={set('ownerPassword2')} dir="ltr" autoComplete="new-password" /></Field>
        </fieldset>

        <fieldset className="rounded-xl border border-gray-200 p-4 grid md:grid-cols-3 gap-3">
          <legend className="px-2 font-bold text-brand-800">حساب العامل (اختياري — صلاحيات محدودة)</legend>
          <Field label="الاسم"><Input value={f.employeeName} onChange={set('employeeName')} /></Field>
          <Field label="اسم المستخدم" hint="اتركه فارغًا لإضافته لاحقًا"><Input value={f.employeeUsername} onChange={set('employeeUsername')} dir="ltr" /></Field>
          <Field label="كلمة المرور"><Input type="password" value={f.employeePassword} onChange={set('employeePassword')} dir="ltr" autoComplete="new-password" /></Field>
        </fieldset>

        <ErrorBox>{err}</ErrorBox>
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!f.shopName.trim() || !f.ownerName.trim() || !f.ownerPassword}>
          بدء استخدام البرنامج
        </Button>
        <p className="text-xs text-gray-500 text-center">احفظ كلمات المرور في مكان آمن. يمكن تغيير كل شيء لاحقًا من الإعدادات.</p>
        <p className="text-xs text-gray-400 text-center">
          {COPYRIGHT} — تطوير {BRAND.developer.displayName} · <span dir="ltr">{BRAND.developer.title}</span>
        </p>
      </form>
    </div>
  );
}
