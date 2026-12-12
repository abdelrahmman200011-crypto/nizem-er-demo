import { FormEvent, useState } from 'react';
import { post } from '../api';
import { useAuth } from '../auth';
import { Button, ErrorBox, Field, Input, Modal, useToast } from '../ui';
import { BRAND, COPYRIGHT, LINKS } from '../brand';
import { isPhone } from '../mobile/detect';

export default function Login() {
  const { refresh } = useAuth();
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [remember, setRemember] = useState(() => isPhone());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await post('/auth/login', { username: username.trim(), password, remember });
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-brand-900 via-brand-800 to-brand-700 p-4">
      <div className="w-full max-w-md">
        <div className="text-center text-white mb-6">
          <div className="w-28 h-28 mx-auto rounded-3xl bg-white flex items-center justify-center shadow-xl"><img src="/logo.svg" alt="Nizem ER" className="w-24 h-24" draggable={false} /></div>
          <h1 className="text-3xl font-extrabold mt-3">Nizem ER</h1>
          <p className="text-white/70">إدارة المحل بالكامل من مكان واحد</p>
        </div>
        <form onSubmit={submit} className="bg-white rounded-2xl shadow-2xl p-7 space-y-4">
          <h2 className="text-xl font-bold text-gray-800">تسجيل الدخول</h2>
          <Field label="اسم المستخدم">
            <Input autoFocus value={username} onChange={(e) => setU(e.target.value)} autoComplete="username" dir="ltr" className="text-start" />
          </Field>
          <Field label="كلمة المرور">
            <Input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" dir="ltr" />
          </Field>
          <label className="flex items-center gap-2 text-sm text-gray-700 select-none cursor-pointer min-h-10">
            <input type="checkbox" className="w-5 h-5 accent-brand-600" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            تذكرني على هذا الجهاز لمدة 30 يومًا <span className="text-xs text-gray-400">(للموبايل الشخصي فقط)</span>
          </label>
          <ErrorBox>{err}</ErrorBox>
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!username || !password}>
            دخول
          </Button>
          <button type="button" onClick={() => setForgot(true)} className="block mx-auto text-sm text-brand-700 hover:underline cursor-pointer">
            نسيت كلمة المرور؟
          </button>
        </form>
        <div className="text-center text-white/75 text-xs mt-5 leading-6">
          <div>{COPYRIGHT}</div>
          <div>
            تطوير <span className="font-bold text-white">{BRAND.developer.displayName}</span> · <span dir="ltr">{BRAND.developer.title}</span>
          </div>
          <div className="flex justify-center gap-3 mt-1">
            <a href={LINKS.instagram} target="_blank" rel="noreferrer" className="hover:text-white" dir="ltr">@{BRAND.developer.instagram}</a>
          </div>
        </div>
      </div>
      <Modal open={forgot} onClose={() => setForgot(false)} title="استعادة كلمة المرور" size="sm">
        <div className="space-y-3 text-sm text-gray-700 leading-7">
          <p>
            <b>العامل:</b> اطلب من صاحب المحل إعادة تعيين كلمة المرور من شاشة «المستخدمون والصلاحيات».
          </p>
          <p>
            <b>صاحب المحل:</b> من جهاز الخادم شغّل الأمر التالي داخل مجلد <code>server</code> وستظهر كلمة مرور مؤقتة:
          </p>
          <pre className="bg-gray-100 rounded-lg p-2 text-start" dir="ltr">
            npm run reset-owner
          </pre>
          <p className="text-gray-500">لأسباب أمنية لا تُرسل كلمات المرور عبر البريد أو الرسائل.</p>
        </div>
      </Modal>
    </div>
  );
}

export function ChangePassword({ forced }: { forced?: boolean }) {
  const { refresh, logout, user } = useAuth();
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (p1 !== p2) return setErr('كلمتا المرور غير متطابقتين');
    if (p1.length < 6) return setErr('كلمة المرور 6 أحرف على الأقل');
    setBusy(true);
    setErr('');
    try {
      await post('/auth/change-password', { currentPassword: cur, newPassword: p1 });
      toast.ok('تم تغيير كلمة المرور');
      setCur('');
      setP1('');
      setP2('');
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const form = (
    <form onSubmit={submit} className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 space-y-4 max-w-md w-full">
      <h2 className="text-xl font-bold">{forced ? 'يجب تغيير كلمة المرور قبل المتابعة' : 'تغيير كلمة المرور'}</h2>
      {forced && <p className="text-sm text-gray-500">مرحبًا {user?.name}. هذه أول مرة تدخل فيها أو تمت إعادة تعيين كلمة مرورك. اختر كلمة مرور خاصة بك.</p>}
      <Field label="كلمة المرور الحالية">
        <Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} dir="ltr" autoComplete="current-password" />
      </Field>
      <Field label="كلمة المرور الجديدة" hint="6 أحرف على الأقل">
        <Input type="password" value={p1} onChange={(e) => setP1(e.target.value)} dir="ltr" autoComplete="new-password" />
      </Field>
      <Field label="تأكيد كلمة المرور الجديدة">
        <Input type="password" value={p2} onChange={(e) => setP2(e.target.value)} dir="ltr" autoComplete="new-password" />
      </Field>
      <ErrorBox>{err}</ErrorBox>
      <div className="flex gap-2">
        <Button type="submit" loading={busy}>
          حفظ
        </Button>
        {forced && (
          <Button type="button" variant="ghost" onClick={logout}>
            خروج
          </Button>
        )}
      </div>
    </form>
  );
  if (forced) return <div className="min-h-screen flex items-center justify-center p-4 bg-gray-100">{form}</div>;
  return form;
}
