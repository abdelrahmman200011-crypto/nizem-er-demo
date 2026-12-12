import { useEffect, useState } from 'react';
import { post, put } from '../api';
import { useAuth } from '../auth';
import { Badge, Button, Card, Check, ErrorBox, Field, fdt, Input, Modal, PageHeader, Select, Spinner, useFetch, useToast } from '../ui';

export default function Users() {
  const { user: me } = useAuth();
  const { data, loading, reload } = useFetch<any[]>('/users');
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="المستخدمون والصلاحيات" sub="صاحب المحل له كل الصلاحيات دائمًا. صلاحيات العامل يحددها صاحب المحل هنا." actions={<Button onClick={() => setEdit({})}>+ مستخدم</Button>} />
      <Card title="المستخدمون" className="mb-5">
        {loading && !data ? <Spinner /> : (
          <table className="tbl">
            <thead><tr><th>الاسم</th><th>اسم المستخدم</th><th>الدور</th><th>حد الخصم</th><th>الحالة</th><th>آخر دخول</th><th /></tr></thead>
            <tbody>
              {data?.map((u) => (
                <tr key={u.id}>
                  <td className="font-semibold">{u.name} {u.id === me!.id && <Badge tone="blue">أنت</Badge>}</td>
                  <td className="num">{u.username}</td>
                  <td>{u.roleName}</td>
                  <td className="num">{u.role === 'owner' ? 'بلا حد' : `${u.discountLimitPercent}%`}</td>
                  <td>{u.isActive ? <Badge tone="green">نشط</Badge> : <Badge tone="red">موقوف</Badge>}{u.mustChangePassword && <Badge tone="amber">بانتظار تغيير كلمة المرور</Badge>}</td>
                  <td className="text-gray-500">{fdt(u.lastLoginAt)}</td>
                  <td><Button size="sm" variant="ghost" onClick={() => setEdit(u)}>تعديل</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Devices />
      <EmployeePermissions />
      {edit && <UserForm u={edit} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), reload())} />}
    </>
  );
}

function UserForm({ u, onClose, onSaved }: { u: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const isNew = !u.id;
  const [f, setF] = useState({ name: u.name ?? '', username: u.username ?? '', role: u.role ?? 'employee', discountLimitPercent: u.discountLimitPercent ?? 5, isActive: u.isActive ?? true, password: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      const body: any = { ...f, discountLimitPercent: Number(f.discountLimitPercent) };
      if (!body.password) delete body.password;
      if (isNew) await post('/users', body);
      else await put(`/users/${u.id}`, body);
      toast.ok(f.password && !isNew ? 'تم الحفظ — سيُطلب من المستخدم تغيير كلمة المرور عند الدخول' : 'تم الحفظ');
      onSaved();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? 'مستخدم جديد' : `تعديل ${u.name}`} footer={<Button onClick={save}>حفظ</Button>}>
      <div className="grid md:grid-cols-2 gap-3">
        <Field label="الاسم" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="اسم المستخدم" hint="حروف إنجليزية وأرقام" required><Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} dir="ltr" /></Field>
        <Field label="الدور"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="employee">العامل</option><option value="owner">صاحب المحل</option></Select></Field>
        {f.role === 'employee' && <Field label="أقصى نسبة خصم مسموحة %"><Input type="number" min="0" max="100" value={f.discountLimitPercent} onChange={(e) => setF({ ...f, discountLimitPercent: e.target.value as any })} /></Field>}
        <Field label={isNew ? 'كلمة المرور المؤقتة' : 'إعادة تعيين كلمة المرور'} hint={isNew ? 'سيُطلب تغييرها عند أول دخول' : 'اتركها فارغة لعدم التغيير'} required={isNew}>
          <Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} dir="ltr" autoComplete="new-password" />
        </Field>
        <div className="flex items-end pb-2"><Check label="الحساب نشط" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} /></div>
      </div>
      <div className="mt-3"><ErrorBox>{err}</ErrorBox></div>
    </Modal>
  );
}

/** الأجهزة المسجّل دخولها الآن — مع إنهاء أي جلسة (مثلًا موبايل ضاع أو اتسرق) */
export function Devices() {
  const toast = useToast();
  const { data, loading, reload } = useFetch<any[]>('/auth/sessions');
  const [busy, setBusy] = useState('');
  const revoke = async (s: any) => {
    if (!confirm(s.current ? 'تسجيل الخروج من هذا الجهاز؟' : `إنهاء جلسة «${s.deviceName}» للمستخدم ${s.userName}؟ سيحتاج لتسجيل الدخول من جديد.`)) return;
    setBusy(s.id);
    try {
      await post(`/auth/sessions/${encodeURIComponent(s.id)}/revoke`);
      toast.ok('تم إنهاء الجلسة');
      if (s.current) window.dispatchEvent(new Event('auth:expired'));
      else reload();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy('');
    }
  };
  const revokeOthers = async () => {
    if (!confirm('تسجيل الخروج من كل أجهزتك الأخرى؟')) return;
    try {
      const r = await post<{ count: number }>('/auth/sessions/revoke-others');
      toast.ok(`تم إنهاء ${r.count} جلسة`);
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <Card title="📱 الأجهزة المسجّل دخولها" className="mb-5" actions={<Button size="sm" variant="outline" onClick={revokeOthers}>خروج من أجهزتي الأخرى</Button>}>
      {loading && !data ? <Spinner /> : (
        <table className="tbl">
          <thead><tr><th>الجهاز</th><th>المستخدم</th><th>آخر نشاط</th><th>تاريخ الدخول</th><th>تنتهي</th><th /></tr></thead>
          <tbody>
            {data?.map((s) => (
              <tr key={s.id}>
                <td className="font-semibold">{s.deviceName} {s.current && <Badge tone="blue">هذا الجهاز</Badge>}<div className="text-xs text-gray-400 num">{s.ip}</div></td>
                <td>{s.userName}</td>
                <td className="text-gray-500">{fdt(s.lastSeenAt)}</td>
                <td className="text-gray-500">{fdt(s.createdAt)}</td>
                <td className="text-gray-500">{fdt(s.expiresAt)}</td>
                <td><Button size="sm" variant="ghost" disabled={busy === s.id} onClick={() => revoke(s)}>{s.current ? 'خروج' : 'إنهاء الجلسة'}</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-xs text-gray-500 px-4 pb-3">تغيير كلمة المرور أو إيقاف الحساب يُنهي جلسات هذا المستخدم على كل الأجهزة تلقائيًا.</p>
    </Card>
  );
}

function EmployeePermissions() {
  const toast = useToast();
  const { data, reload } = useFetch<any[]>('/roles/permissions');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (data) setSel(new Set(data.filter((p) => p.employee).map((p) => p.key)));
  }, [data]);
  const locked = ['users.manage', 'settings.manage'];
  const groups = [...new Set((data ?? []).map((p) => p.group))];
  const save = async () => {
    try {
      await put('/roles/employee/permissions', { keys: [...sel] });
      toast.ok('تم حفظ صلاحيات العامل');
      setDirty(false);
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <Card title="صلاحيات العامل" actions={<Button onClick={save} disabled={!dirty}>حفظ الصلاحيات</Button>}>
      {!data ? <Spinner /> : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4 p-4">
          {groups.map((g) => (
            <div key={g} className="rounded-xl border border-gray-200 p-3">
              <b className="block mb-2 text-brand-800">{g}</b>
              <div className="space-y-1.5">
                {data.filter((p) => p.group === g).map((p) => (
                  <div key={p.key}>
                    <Check
                      label={p.description}
                      disabled={locked.includes(p.key)}
                      checked={sel.has(p.key)}
                      onChange={(v) => {
                        const s = new Set(sel);
                        v ? s.add(p.key) : s.delete(p.key);
                        setSel(s);
                        setDirty(true);
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
          <p className="text-xs text-gray-500 md:col-span-2 xl:col-span-3">إدارة المستخدمين والإعدادات متاحة لصاحب المحل فقط. «عرض تكلفة الشراء» و«عرض الأرباح» و«التقارير المالية» تكشف أسرار المحل المالية — امنحها بحذر.</p>
        </div>
      )}
    </Card>
  );
}
