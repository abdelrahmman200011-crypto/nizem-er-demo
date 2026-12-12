import { useEffect, useState } from 'react';
import { post, put, qs } from '../api';
import { useAuth } from '../auth';
import { Badge, Button, Card, Check, Empty, ErrorBox, ExportButtons, Field, fdt, Input, Modal, Money, PageHeader, Select, Spinner, Textarea, useFetch, useToast } from '../ui';
import { Statement } from '../statement';
import { SaleDetail } from './Sales';

export default function Customers() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [withDebt, setWithDebt] = useState(false);
  const { data, loading, reload } = useFetch<any[]>(`/customers${qs({ q, withDebt: withDebt ? 1 : '' })}`);
  const [edit, setEdit] = useState<any | null>(null);
  const [stmt, setStmt] = useState<any | null>(null);
  const [pay, setPay] = useState<any | null>(null);
  const debts = can('customers.debts');
  const rows = data ?? [];
  return (
    <>
      <PageHeader title="العملاء والديون" sub="رصيد العميل = الفواتير الآجلة − الدفعات − المرتجعات" />
      <Card>
        <div className="flex flex-wrap justify-between gap-2 p-3 border-b border-gray-100">
          <div className="flex gap-3 items-center">
            <Input placeholder="بحث بالاسم أو الهاتف" data-search value={q} onChange={(e) => setQ(e.target.value)} className="!w-64" />
            {debts && <Check label="عليهم ديون فقط" checked={withDebt} onChange={setWithDebt} />}
          </div>
          <div className="flex gap-2">
            <ExportButtons filename="customers" rows={rows} columns={[{ key: 'name', label: 'العميل' }, { key: 'phone', label: 'الهاتف' }, ...(debts ? [{ key: 'totalDebit', label: 'إجمالي المديونية' }, { key: 'totalPaid', label: 'المدفوع' }, { key: 'balance', label: 'المتبقي' }] : [])]} />
            {can('customers.manage') && <Button onClick={() => setEdit({})}>+ عميل</Button>}
          </div>
        </div>
        {loading && !data ? <Spinner /> : !rows.length ? <Empty /> : (
          <table className="tbl">
            <thead>
              <tr>
                <th>العميل</th><th>الهاتف</th><th>الآجل</th>
                {debts && <><th>إجمالي المديونية</th><th>المدفوع / المرتجع</th><th>المتبقي</th></>}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="font-semibold">{c.name}{c.isWholesale && <span className="ms-1"><Badge tone="blue">جملة</Badge></span>}{c.address && <div className="text-xs text-gray-500 font-normal">{c.address}</div>}</td>
                  <td className="num">{c.phone}</td>
                  <td>{c.creditEnabled ? <Badge tone="blue">مسموح{c.creditLimit > 0 ? ` حتى ${c.creditLimit}` : ''}</Badge> : <Badge>نقدي فقط</Badge>}</td>
                  {debts && (
                    <>
                      <td><Money v={c.totalDebit} /></td>
                      <td><Money v={c.totalPaid} /></td>
                      <td>{c.balance > 0 ? <Money v={c.balance} className="font-bold text-red-600" /> : <Money v={c.balance} />}</td>
                    </>
                  )}
                  <td className="whitespace-nowrap">
                    {debts && <Button size="sm" variant="ghost" onClick={() => setStmt(c)}>كشف حساب</Button>}
                    {can('customers.collect') && c.balance > 0 && <Button size="sm" variant="ghost" onClick={() => setPay(c)}>تحصيل</Button>}
                    {can('customers.manage') && <Button size="sm" variant="ghost" onClick={() => setEdit(c)}>تعديل</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
            {debts && <tfoot><tr><td colSpan={5}>إجمالي ديون العملاء</td><td><Money v={rows.reduce((a, c) => a + Math.max(0, c.balance), 0)} /></td><td /></tr></tfoot>}
          </table>
        )}
      </Card>
      {edit && <CustomerForm c={edit} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), reload())} />}
      {stmt && <CustomerStatement c={stmt} onClose={() => setStmt(null)} />}
      {pay && <CollectModal c={pay} onClose={() => setPay(null)} onDone={() => (setPay(null), reload())} />}
    </>
  );
}

function CustomerForm({ c, onClose, onSaved }: { c: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const isNew = !c.id;
  const [f, setF] = useState({ name: c.name ?? '', phone: c.phone ?? '', address: c.address ?? '', notes: c.notes ?? '', creditEnabled: c.creditEnabled ?? false, creditLimit: c.creditLimit ?? 0, isActive: c.isActive ?? true, isWholesale: c.isWholesale ?? false, openingBalance: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      const body = { ...f, creditLimit: Number(f.creditLimit) || 0 };
      if (isNew) await post('/customers', { ...body, openingBalance: Number(f.openingBalance) || 0 });
      else {
        const { openingBalance, ...rest } = body;
        void openingBalance;
        await put(`/customers/${c.id}`, rest);
      }
      toast.ok('تم الحفظ');
      onSaved();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? 'عميل جديد' : `تعديل ${c.name}`} footer={<Button onClick={save} disabled={f.name.trim().length < 2}>حفظ</Button>}>
      <div className="grid md:grid-cols-2 gap-3">
        <Field label="الاسم" required><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="الهاتف"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} dir="ltr" /></Field>
        <Field label="العنوان" className="md:col-span-2"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <div className="md:col-span-2 rounded-lg bg-violet-50 p-2"><Check label="🏷 زبون جملة — يتباع له بسعر الجملة (لو المنتج ليه سعر جملة)" checked={f.isWholesale} onChange={(v) => setF({ ...f, isWholesale: v })} /></div>
        <div className="flex items-center"><Check label="السماح بالبيع الآجل" checked={f.creditEnabled} onChange={(v) => setF({ ...f, creditEnabled: v })} /></div>
        <Field label="حد الائتمان" hint="0 = بدون حد"><Input type="number" min="0" step="0.01" value={f.creditLimit} onChange={(e) => setF({ ...f, creditLimit: e.target.value as any })} disabled={!f.creditEnabled} /></Field>
        {isNew && <Field label="رصيد افتتاحي (دين سابق على العميل)"><Input type="number" min="0" step="0.01" value={f.openingBalance} onChange={(e) => setF({ ...f, openingBalance: e.target.value })} /></Field>}
        <Field label="ملاحظات" className="md:col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {!isNew && <Check label="نشط" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />}
      </div>
      <div className="mt-3"><ErrorBox>{err}</ErrorBox></div>
    </Modal>
  );
}

function CustomerStatement({ c, onClose }: { c: any; onClose: () => void }) {
  const { data } = useFetch<any>(`/customers/${c.id}/statement`);
  const [sale, setSale] = useState<number | null>(null);
  return (
    <Modal open onClose={onClose} title={`كشف حساب العميل: ${c.name}`} size="xl">
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <Statement title="كشف حساب عميل" party={data.customer} rows={data.rows} balance={data.balance} debitLabel="مدين (عليه)" creditLabel="دائن (له)" balanceLabel="المتبقي على العميل" />
          {data.sales.length > 0 && (
            <div>
              <b className="block mb-1">آخر الفواتير</b>
              <div className="flex flex-wrap gap-2">
                {data.sales.map((s: any) => (
                  <button key={s.id} onClick={() => setSale(s.id)} className="text-xs border border-gray-200 rounded-lg px-2 py-1 hover:bg-gray-50 cursor-pointer">
                    <span className="num">{s.invoiceNumber}</span> · {fdt(s.createdAt)} · <Money v={s.total} cur={false} />{s.due > 0 && <span className="text-red-600"> (آجل {s.due})</span>}{s.status === 'CANCELLED' && ' · ملغاة'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {sale && <SaleDetail id={sale} onClose={() => setSale(null)} />}
    </Modal>
  );
}

function CollectModal({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: methods } = useFetch<any[]>('/payment-methods');
  const [amount, setAmount] = useState('');
  const [methodId, setMethodId] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (methods && !methodId) setMethodId(String(methods.find((m) => m.code === 'cash')?.id ?? ''));
  }, [methods, methodId]);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await post(`/customers/${c.id}/payments`, { amount: Number(amount), paymentMethodId: Number(methodId), note });
      toast.ok(`تم التحصيل — الرصيد المتبقي ${r.newBalance}`);
      onDone();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`تحصيل من ${c.name}`} size="sm" footer={<Button onClick={submit} loading={busy} disabled={!(Number(amount) > 0)}>تسجيل الدفعة</Button>}>
      <div className="space-y-3">
        <div className="rounded-lg bg-gray-50 p-3 flex justify-between"><span>المستحق</span><Money v={c.balance} className="font-bold text-red-600" /></div>
        <Field label="المبلغ المستلم">
          <div className="flex gap-2">
            <Input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
            <Button variant="outline" onClick={() => setAmount(String(c.balance))}>الكل</Button>
          </div>
        </Field>
        <Field label="طريقة الدفع"><Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>{methods?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>
        <Field label="ملاحظة"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {Number(amount) > 0 && <div className="text-sm">الرصيد بعد التحصيل: <Money v={c.balance - Number(amount)} className="font-bold" /></div>}
        <ErrorBox>{err}</ErrorBox>
      </div>
    </Modal>
  );
}
