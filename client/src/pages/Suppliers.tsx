import { useState } from 'react';
import { post, put, qs } from '../api';
import { useAuth } from '../auth';
import { Badge, Button, Card, Check, cx, Empty, ErrorBox, ExportButtons, Field, fdate, Input, Modal, Money, money, PageHeader, Select, Spinner, Tabs, Textarea, useFetch, useToast } from '../ui';
import { Statement } from '../statement';
import { SupplierPay } from './Purchases';
import { matches } from '../search';

export default function Suppliers() {
  const [tab, setTab] = useState<'list' | 'compare'>('list');
  return (
    <>
      <PageHeader title="الموردون" sub="أرصدة الموردين وكشوف الحساب ومقارنة الأسعار" />
      <Tabs tabs={[{ key: 'list', label: 'الموردون والمستحقات' }, { key: 'compare', label: 'مقارنة الأسعار' }]} value={tab} onChange={setTab} />
      {tab === 'list' ? <SupplierList /> : <Compare />}
    </>
  );
}

function SupplierList() {
  const { can } = useAuth();
  const { data, loading, reload } = useFetch<any[]>('/suppliers');
  const [edit, setEdit] = useState<any | null>(null);
  const [stmt, setStmt] = useState<any | null>(null);
  const [pay, setPay] = useState<any | null>(null);
  const [q, setQ] = useState('');
  const rows = (data ?? []).filter((s) => matches(q, s.name, s.phone));
  return (
    <Card>
      <div className="flex justify-between gap-2 p-3 border-b border-gray-100">
        <Input placeholder="بحث" data-search value={q} onChange={(e) => setQ(e.target.value)} className="!w-64" />
        <div className="flex gap-2">
          <ExportButtons filename="suppliers" rows={rows} columns={[{ key: 'name', label: 'المورد' }, { key: 'phone', label: 'الهاتف' }, { key: 'totalPurchases', label: 'إجمالي المشتريات' }, { key: 'balance', label: 'المستحق' }]} />
          {can('suppliers.manage') && <Button onClick={() => setEdit({})}>+ مورد</Button>}
        </div>
      </div>
      {loading && !data ? <Spinner /> : !rows.length ? <Empty /> : (
        <table className="tbl">
          <thead><tr><th>المورد</th><th>الهاتف</th><th>العنوان</th><th>إجمالي المشتريات</th><th>آخر توريد</th><th>المستحق له</th><th /></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td className="font-semibold">{s.name} {!s.isActive && <Badge tone="red">موقوف</Badge>}</td>
                <td className="num">{s.phone}</td>
                <td className="text-sm">{s.address}</td>
                <td><Money v={s.totalPurchases} /></td>
                <td>{fdate(s.lastPurchaseAt)}</td>
                <td>{s.balance > 0 ? <Money v={s.balance} className="font-bold text-red-600" /> : <Money v={s.balance} />}</td>
                <td className="whitespace-nowrap">
                  <Button size="sm" variant="ghost" onClick={() => setStmt(s)}>كشف حساب</Button>
                  {can('suppliers.manage') && s.balance > 0 && <Button size="sm" variant="ghost" onClick={() => setPay(s)}>سداد</Button>}
                  {can('suppliers.manage') && <Button size="sm" variant="ghost" onClick={() => setEdit(s)}>تعديل</Button>}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={5}>إجمالي المستحقات</td><td><Money v={rows.reduce((a, s) => a + Math.max(0, s.balance), 0)} /></td><td /></tr></tfoot>
        </table>
      )}
      {edit && <SupplierForm s={edit} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), reload())} />}
      {stmt && <SupplierStatement s={stmt} onClose={() => setStmt(null)} />}
      {pay && <SupplierPay supplierId={pay.id} onClose={() => setPay(null)} onDone={() => (setPay(null), reload())} />}
    </Card>
  );
}

function SupplierForm({ s, onClose, onSaved }: { s: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const isNew = !s.id;
  const [f, setF] = useState({ name: s.name ?? '', phone: s.phone ?? '', address: s.address ?? '', notes: s.notes ?? '', isActive: s.isActive ?? true, openingBalance: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      if (isNew) await post('/suppliers', { ...f, openingBalance: Number(f.openingBalance) || 0 });
      else await put(`/suppliers/${s.id}`, { name: f.name, phone: f.phone, address: f.address, notes: f.notes, isActive: f.isActive });
      toast.ok('تم الحفظ');
      onSaved();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? 'مورد جديد' : `تعديل ${s.name}`} footer={<Button onClick={save} disabled={f.name.trim().length < 2}>حفظ</Button>}>
      <div className="grid md:grid-cols-2 gap-3">
        <Field label="الاسم" required><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="الهاتف"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} dir="ltr" /></Field>
        <Field label="العنوان" className="md:col-span-2"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="ملاحظات (جودة، مواعيد توصيل، شروط دفع)" className="md:col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {isNew && <Field label="رصيد افتتاحي مستحق للمورد"><Input type="number" min="0" step="0.01" value={f.openingBalance} onChange={(e) => setF({ ...f, openingBalance: e.target.value })} /></Field>}
        <div className="flex items-end pb-2"><Check label="نشط" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} /></div>
      </div>
      <div className="mt-3"><ErrorBox>{err}</ErrorBox></div>
    </Modal>
  );
}

function SupplierStatement({ s, onClose }: { s: any; onClose: () => void }) {
  const { data } = useFetch<any>(`/suppliers/${s.id}/statement`);
  return (
    <Modal open onClose={onClose} title={`كشف حساب المورد: ${s.name}`} size="xl">
      {!data ? <Spinner /> : <Statement title="كشف حساب مورد" party={data.supplier} rows={data.rows} balance={data.balance} debitLabel="علينا (مشتريات)" creditLabel="لنا (سداد/مرتجع)" balanceLabel="المستحق للمورد" />}
    </Modal>
  );
}

function Compare() {
  const { can } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState('');
  const { data, loading, reload } = useFetch<any>(`/suppliers-prices/comparison${qs({ q })}`);
  const { data: suppliers } = useFetch<any[]>('/suppliers');
  const { data: products } = useFetch<any[]>('/products');
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ supplierId: '', productId: '', price: '', notes: '' });
  const addQuote = async () => {
    try {
      await post('/suppliers-prices', { supplierId: Number(f.supplierId), productId: Number(f.productId), price: Number(f.price), notes: f.notes });
      toast.ok('تم تسجيل عرض السعر');
      setAdding(false);
      setF({ supplierId: '', productId: '', price: '', notes: '' });
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <Card>
      <div className="flex justify-between gap-2 p-3 border-b border-gray-100">
        <Input placeholder="ابحث عن منتج" value={q} onChange={(e) => setQ(e.target.value)} className="!w-64" />
        {can('suppliers.manage') && <Button onClick={() => setAdding(true)}>+ تسجيل عرض سعر</Button>}
      </div>
      <div className="px-4 py-2 text-xs text-amber-800 bg-amber-50 border-b border-amber-100">
        يُظلَّل أقل سعر مسجل لكل منتج مع تاريخ آخر سعر. أقل سعر ليس بالضرورة أفضل عرض — راجع الجودة والتوصيل وشروط الدفع (في ملاحظات المورد).
      </div>
      {loading && !data ? <Spinner /> : !data?.rows.length ? <Empty>لا توجد أسعار مسجلة بعد. تُسجَّل تلقائيًا مع كل استلام مشتريات، أو أضف عرض سعر يدويًا.</Empty> : (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>المنتج</th>{data.suppliers.map((s: any) => <th key={s.id}>{s.name}</th>)}</tr></thead>
            <tbody>
              {data.rows.map((r: any) => (
                <tr key={r.productId}>
                  <td className="font-semibold">{r.productName}</td>
                  {data.suppliers.map((s: any) => {
                    const p = r.prices[s.id];
                    const best = r.minSupplierIds.includes(s.id) && Object.keys(r.prices).length > 1;
                    return (
                      <td key={s.id} className={cx(best && 'bg-brand-50')}>
                        {p ? (
                          <div>
                            <span className={cx('num font-bold', best && 'text-brand-700')}>{money(p.price)}</span> {best && <Badge tone="green">الأقل</Badge>}
                            <div className="text-[11px] text-gray-500">{fdate(p.recordedAt)} · {p.source === 'QUOTE' ? 'عرض سعر' : 'شراء فعلي'}{p.notes ? ` · ${p.notes}` : ''}</div>
                          </div>
                        ) : <span className="text-gray-300">—</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title="تسجيل عرض سعر من مورد" size="sm" footer={<Button onClick={addQuote} disabled={!f.supplierId || !f.productId || !(Number(f.price) > 0)}>حفظ</Button>}>
        <div className="space-y-3">
          <Field label="المورد"><Select value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}><option value="">اختر</option>{suppliers?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="المنتج"><Select value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })}><option value="">اختر</option>{products?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
          <Field label="السعر"><Input type="number" min="0" step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
          <Field label="ملاحظات (حد أدنى للطلب، توصيل...)"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
      </Modal>
    </Card>
  );
}
