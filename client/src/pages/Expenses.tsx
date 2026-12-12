import { useEffect, useState } from 'react';
import { post, qs } from '../api';
import { useAuth } from '../auth';
import { Badge, Button, Card, DateRange, daysAgo, Empty, ErrorBox, ExportButtons, Field, fdt, Input, Modal, Money, PageHeader, Select, Spinner, today, useFetch, usePrompt, useToast } from '../ui';

export default function Expenses() {
  const { can } = useAuth();
  const toast = useToast();
  const prompt = usePrompt();
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const [cat, setCat] = useState('');
  const { data: cats } = useFetch<any[]>('/expense-categories');
  const { data, loading, reload } = useFetch<any[]>(can('expenses.view') ? `/expenses${qs({ from, to, categoryId: cat })}` : null);
  const [adding, setAdding] = useState(false);
  const rows = data ?? [];
  const active = rows.filter((e) => !e.isVoided);

  const voidExp = async (e: any) => {
    const reason = await prompt({ title: 'إلغاء مصروف', message: `سيُعاد مبلغ ${e.amount} للخزينة بحركة عكسية.`, input: 'سبب الإلغاء', danger: true, confirmText: 'إلغاء المصروف' });
    if (!reason) return;
    try {
      await post(`/expenses/${e.id}/void`, { reason });
      toast.ok('تم إلغاء المصروف');
      reload();
    } catch (er) {
      toast.err(er);
    }
  };

  return (
    <>
      <PageHeader title="المصروفات" sub="كل مصروف يُخصم من الخزينة ويظهر في تقرير الأرباح" actions={can('expenses.create') && <Button onClick={() => setAdding(true)}>+ تسجيل مصروف</Button>} />
      {!can('expenses.view') ? (
        <Card><Empty>يمكنك تسجيل المصروفات فقط. عرض السجل متاح لصاحب المحل.</Empty></Card>
      ) : (
        <Card>
          <div className="flex flex-wrap gap-2 items-center justify-between p-3 border-b border-gray-100">
            <DateRange from={from} to={to} onChange={(f, t) => (setFrom(f), setTo(t))} />
            <div className="flex gap-2">
              <Select value={cat} onChange={(e) => setCat(e.target.value)} className="!w-40"><option value="">كل الأنواع</option>{cats?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
              <ExportButtons filename="expenses" rows={active.map((e) => ({ ...e, createdAt: fdt(e.createdAt) }))} columns={[{ key: 'createdAt', label: 'التاريخ' }, { key: 'categoryName', label: 'النوع' }, { key: 'description', label: 'الوصف' }, { key: 'amount', label: 'المبلغ' }, { key: 'userName', label: 'المستخدم' }]} />
            </div>
          </div>
          {loading && !data ? <Spinner /> : !rows.length ? <Empty /> : (
            <table className="tbl">
              <thead><tr><th>التاريخ</th><th>النوع</th><th>الوصف</th><th>المبلغ</th><th>المستخدم</th><th /></tr></thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className={e.isVoided ? 'opacity-50' : ''}>
                    <td className="text-gray-500">{fdt(e.createdAt)}</td>
                    <td>{e.categoryName}</td>
                    <td>{e.description}{e.isVoided && <div className="text-xs text-red-600">ملغى: {e.voidReason} ({e.voidedByName})</div>}</td>
                    <td><Money v={e.amount} className={e.isVoided ? 'line-through' : ''} /></td>
                    <td>{e.userName}</td>
                    <td>{e.isVoided ? <Badge tone="red">ملغى</Badge> : can('cashbox.manage') && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => voidExp(e)}>إلغاء</Button>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={3}>الإجمالي ({active.length})</td><td><Money v={active.reduce((a, e) => a + e.amount, 0)} /></td><td colSpan={2} /></tr></tfoot>
            </table>
          )}
        </Card>
      )}
      {adding && <ExpenseForm cats={cats ?? []} onClose={() => setAdding(false)} onDone={() => (setAdding(false), reload())} />}
    </>
  );
}

function ExpenseForm({ cats, onClose, onDone }: { cats: any[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: methods } = useFetch<any[]>('/payment-methods');
  const [f, setF] = useState({ categoryId: '', amount: '', description: '', paymentMethodId: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (methods && !f.paymentMethodId) setF((x) => ({ ...x, paymentMethodId: String(methods.find((m) => m.code === 'cash')?.id ?? '') }));
  }, [methods, f.paymentMethodId]);
  const submit = async () => {
    setBusy(true);
    try {
      await post('/expenses', { categoryId: Number(f.categoryId), amount: Number(f.amount), description: f.description, paymentMethodId: Number(f.paymentMethodId) });
      toast.ok('تم تسجيل المصروف');
      onDone();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="تسجيل مصروف" size="sm" footer={<Button onClick={submit} loading={busy} disabled={!f.categoryId || !(Number(f.amount) > 0) || f.description.trim().length < 2}>حفظ</Button>}>
      <div className="space-y-3">
        <Field label="نوع المصروف" required><Select value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">اختر</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="القيمة" required><Input type="number" min="0" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="الوصف" required><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="طريقة الدفع"><Select value={f.paymentMethodId} onChange={(e) => setF({ ...f, paymentMethodId: e.target.value })}>{methods?.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.cashbox.name})</option>)}</Select></Field>
        <ErrorBox>{err}</ErrorBox>
      </div>
    </Modal>
  );
}
