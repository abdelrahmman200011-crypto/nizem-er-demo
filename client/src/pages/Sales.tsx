import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { post, qs } from '../api';
import { useAuth } from '../auth';
import { Badge, Button, Card, DateRange, Empty, ErrorBox, ExportButtons, Field, fdt, Input, Modal, Money, money, PageHeader, qty, Select, Spinner, Tabs, Textarea, today, useFetch, usePrompt, useToast } from '../ui';
import { printReceipt } from '../receipt';
import { openWhatsApp, saleText } from '../whatsapp';

export default function Sales() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as 'list' | 'approvals') || 'list';
  return (
    <>
      <PageHeader title="الفواتير والمرتجعات" sub="كل فاتورة لها رقم فريد، والإلغاء يتم بحركات عكسية مع تسجيل السبب" />
      <Tabs
        tabs={[
          { key: 'list', label: 'الفواتير' },
          { key: 'approvals', label: can('sales.void') ? 'طلبات الإلغاء' : 'طلباتي', hidden: !can('sales.void', 'sales.void.request') },
        ]}
        value={tab}
        onChange={(k) => setSp({ tab: k })}
      />
      {tab === 'list' ? <SalesList /> : <Approvals />}
    </>
  );
}

function SalesList() {
  const { can } = useAuth();
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const { data, loading, error, reload } = useFetch<any[]>(`/sales${qs({ from, to, q, status })}`);
  const [openId, setOpenId] = useState<number | null>(null);
  const rows = data ?? [];
  const done = rows.filter((r) => r.status === 'COMPLETED');
  const showProfit = can('profit.view');

  return (
    <Card>
      <div className="flex flex-wrap gap-2 items-center justify-between p-3 border-b border-gray-100">
        <DateRange from={from} to={to} onChange={(f, t) => (setFrom(f), setTo(t))} />
        <div className="flex gap-2 items-center">
          <Input placeholder="رقم الفاتورة أو العميل" data-search value={q} onChange={(e) => setQ(e.target.value)} className="!w-52" />
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="!w-32">
            <option value="">كل الحالات</option>
            <option value="COMPLETED">معتمدة</option>
            <option value="CANCELLED">ملغاة</option>
          </Select>
          <ExportButtons
            filename={`sales-${from}-${to}`}
            rows={rows.map((r) => ({ ...r, createdAt: fdt(r.createdAt), status: r.status === 'COMPLETED' ? 'معتمدة' : 'ملغاة' }))}
            columns={[
              { key: 'invoiceNumber', label: 'رقم الفاتورة' },
              { key: 'createdAt', label: 'التاريخ' },
              { key: 'customerName', label: 'العميل' },
              { key: 'userName', label: 'المستخدم' },
              { key: 'total', label: 'الإجمالي' },
              { key: 'paid', label: 'المدفوع' },
              { key: 'due', label: 'الآجل' },
              { key: 'returnsTotal', label: 'المرتجعات' },
              ...(showProfit ? [{ key: 'profit', label: 'الربح' }] : []),
              { key: 'status', label: 'الحالة' },
            ]}
          />
        </div>
      </div>
      <ErrorBox>{error}</ErrorBox>
      {loading && !data ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty>لا توجد فواتير في هذه الفترة</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>رقم الفاتورة</th>
                <th>التاريخ</th>
                <th>العميل</th>
                <th>المستخدم</th>
                <th>الإجمالي</th>
                <th>المدفوع</th>
                <th>الآجل</th>
                <th>مرتجعات</th>
                {showProfit && <th>الربح</th>}
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="cursor-pointer" onClick={() => setOpenId(s.id)}>
                  <td className="num font-semibold text-brand-700">{s.invoiceNumber}</td>
                  <td className="text-gray-500">{fdt(s.createdAt)}</td>
                  <td>{s.customerName ?? '—'}</td>
                  <td>{s.userName}</td>
                  <td><Money v={s.total} /></td>
                  <td><Money v={s.paid} /></td>
                  <td>{s.due > 0 ? <Money v={s.due} className="text-red-600" /> : '—'}</td>
                  <td>{s.returnsTotal > 0 ? <Money v={s.returnsTotal} /> : '—'}</td>
                  {showProfit && <td><Money v={s.profit} /></td>}
                  <td>{s.status === 'COMPLETED' ? <Badge tone="green">معتمدة</Badge> : <Badge tone="red">ملغاة</Badge>}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4}>الإجمالي ({done.length} فاتورة معتمدة)</td>
                <td><Money v={done.reduce((a, r) => a + r.total, 0)} /></td>
                <td><Money v={done.reduce((a, r) => a + r.paid, 0)} /></td>
                <td><Money v={done.reduce((a, r) => a + r.due, 0)} /></td>
                <td><Money v={done.reduce((a, r) => a + (r.returnsTotal ?? 0), 0)} /></td>
                {showProfit && <td><Money v={done.reduce((a, r) => a + r.profit, 0)} /></td>}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {openId && <SaleDetail id={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </Card>
  );
}

export function SaleDetail({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged?: () => void }) {
  const { can, settings } = useAuth();
  const toast = useToast();
  const prompt = usePrompt();
  const { data: s, reload } = useFetch<any>(`/sales/${id}`);
  const [returning, setReturning] = useState(false);

  const cancel = async () => {
    const direct = can('sales.void');
    const reason = await prompt({
      title: direct ? `إلغاء الفاتورة ${s.invoiceNumber}` : `طلب إلغاء الفاتورة ${s.invoiceNumber}`,
      message: direct ? 'سيتم عكس كل حركاتها: إرجاع الكميات للمخزن، وعكس المبالغ في الخزينة، وإلغاء الآجل من حساب العميل.' : 'سيُرسل الطلب لصاحب المحل للموافقة.',
      input: 'سبب الإلغاء',
      confirmText: direct ? 'إلغاء الفاتورة' : 'إرسال الطلب',
      danger: true,
    });
    if (!reason) return;
    try {
      const r = await post(`/sales/${id}/cancel`, { reason });
      toast.ok(r.status === 'CANCELLED' ? 'تم إلغاء الفاتورة وعكس حركاتها' : 'تم إرسال طلب الإلغاء لصاحب المحل');
      reload();
      onChanged?.();
    } catch (e) {
      toast.err(e);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={s ? `فاتورة ${s.invoiceNumber}` : 'فاتورة'}
      footer={
        s && (
          <>
            <Button variant="outline" className="!border-green-500 !text-green-700" onClick={() => openWhatsApp(s.customerPhone, saleText(s, settings))}>📲 واتساب</Button>
            <Button variant="outline" onClick={() => printReceipt(s, settings)}>🖨 طباعة</Button>
            {s.status === 'COMPLETED' && can('sales.return') && s.items.some((i: any) => i.quantity > i.returnedQty) && (
              <Button variant="secondary" onClick={() => setReturning(true)}>↩ مرتجع</Button>
            )}
            {s.status === 'COMPLETED' && !s.returns.length && can('sales.void', 'sales.void.request') && !s.pendingCancelRequest && (
              <Button variant="danger" onClick={cancel}>{can('sales.void') ? 'إلغاء الفاتورة' : 'طلب إلغاء'}</Button>
            )}
          </>
        )
      }
    >
      {!s ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <Info label="التاريخ" v={fdt(s.createdAt)} />
            <Info label="الكاشير" v={s.userName} />
            <Info label="العميل" v={s.customerName ?? 'نقدي'} />
            <Info label="الحالة" v={s.status === 'COMPLETED' ? <Badge tone="green">معتمدة</Badge> : <Badge tone="red">ملغاة</Badge>} />
          </div>
          {s.status === 'CANCELLED' && <ErrorBox>أُلغيت بواسطة {s.cancelledByName} في {fdt(s.cancelledAt)} — السبب: {s.cancelReason}</ErrorBox>}
          {s.pendingCancelRequest && <div className="rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2 text-sm">يوجد طلب إلغاء بانتظار موافقة صاحب المحل</div>}
          <table className="tbl">
            <thead>
              <tr>
                <th>الصنف</th>
                <th>الكمية</th>
                <th>السعر</th>
                <th>خصم</th>
                <th>الإجمالي</th>
                <th>مرتجع</th>
                {can('profit.view') && <th>التكلفة</th>}
              </tr>
            </thead>
            <tbody>
              {s.items.map((i: any) => (
                <tr key={i.id}>
                  <td>{i.productName}</td>
                  <td className="num">
                    {i.packs ? (
                      <>
                        {qty(i.packs)} {i.packName} <span className="text-xs text-gray-400">({qty(i.quantity)} قطعة{i.location === 'WAREHOUSE' ? '، مخزن' : ''})</span>
                      </>
                    ) : (
                      qty(i.quantity)
                    )}
                  </td>
                  <td><Money v={i.packs ? i.unitPrice * i.packSize : i.unitPrice} cur={false} /></td>
                  <td>{i.discount > 0 ? <Money v={i.discount} cur={false} /> : '—'}</td>
                  <td><Money v={i.lineTotal} /></td>
                  <td className="num">{i.returnedQty > 0 ? qty(i.returnedQty) : '—'}</td>
                  {can('profit.view') && <td><Money v={i.costSnapshot} cur={false} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="grid md:grid-cols-2 gap-4">
            <div className="text-sm space-y-1">
              <b>المدفوعات</b>
              {s.payments.length === 0 && <div className="text-gray-400">لا يوجد (آجل بالكامل)</div>}
              {s.payments.map((p: any, i: number) => (
                <div key={i} className="flex justify-between"><span>{p.method}</span><Money v={p.amount} /></div>
              ))}
              {s.returns.length > 0 && (
                <>
                  <b className="block pt-2">المرتجعات</b>
                  {s.returns.map((r: any) => (
                    <div key={r.id} className="flex justify-between text-gray-600">
                      <span>{r.returnNumber} · {r.refundMethod === 'CASH' ? 'نقدي' : 'خصم من المديونية'} · {r.reason} · {r.userName}</span>
                      <Money v={r.totalRefund} />
                    </div>
                  ))}
                </>
              )}
            </div>
            <div className="rounded-lg bg-gray-50 p-3 text-sm space-y-1">
              <div className="flex justify-between"><span>المجموع</span><Money v={s.subtotal} /></div>
              {s.discount > 0 && <div className="flex justify-between"><span>خصم الفاتورة</span><Money v={-s.discount} /></div>}
              {s.tax > 0 && <div className="flex justify-between"><span>ضريبة {s.taxRate}%</span><Money v={s.tax} /></div>}
              <div className="flex justify-between font-bold text-lg border-t pt-1"><span>الإجمالي</span><Money v={s.total} /></div>
              <div className="flex justify-between"><span>المدفوع</span><Money v={s.paid} /></div>
              {s.due > 0 && <div className="flex justify-between text-red-600"><span>آجل</span><Money v={s.due} /></div>}
              {s.profit !== undefined && <div className="flex justify-between text-brand-700"><span>ربح الفاتورة (قبل المرتجعات)</span><Money v={s.profit} /></div>}
            </div>
          </div>
        </div>
      )}
      {returning && s && (
        <ReturnModal
          sale={s}
          onClose={() => setReturning(false)}
          onDone={() => {
            setReturning(false);
            reload();
            onChanged?.();
          }}
        />
      )}
    </Modal>
  );
}

const Info = ({ label, v }: { label: string; v: React.ReactNode }) => (
  <div>
    <div className="text-gray-500 text-xs">{label}</div>
    <div className="font-semibold">{v}</div>
  </div>
);

function ReturnModal({ sale, onClose, onDone }: { sale: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: methods } = useFetch<any[]>('/payment-methods');
  const [q, setQ] = useState<Record<number, string>>({});
  const [reason, setReason] = useState('');
  const [refundMethod, setRM] = useState<'CASH' | 'CREDIT'>(sale.customerId && sale.due > 0 ? 'CREDIT' : 'CASH');
  const [methodId, setMethodId] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const items = sale.items.filter((i: any) => i.quantity > i.returnedQty);
  const refund = items.reduce((a: number, i: any) => a + (Number(q[i.id]) || 0) * i.netUnitPrice * (1 + sale.taxRate / 100), 0);

  const submit = async () => {
    const lines = items.filter((i: any) => Number(q[i.id]) > 0).map((i: any) => ({ saleItemId: i.id, quantity: Number(q[i.id]) }));
    if (!lines.length) return setErr('حدد كمية مرتجعة لصنف واحد على الأقل');
    setBusy(true);
    try {
      const r = await post(`/sales/${sale.id}/returns`, { items: lines, reason, refundMethod, paymentMethodId: methodId ? Number(methodId) : undefined });
      toast.ok(`تم تسجيل المرتجع ${r.returnNumber} بقيمة ${money(r.totalRefund)}`);
      onDone();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`مرتجع من الفاتورة ${sale.invoiceNumber}`} footer={<Button onClick={submit} loading={busy} disabled={reason.trim().length < 3}>تسجيل المرتجع</Button>}>
      <div className="space-y-3">
        <table className="tbl">
          <thead>
            <tr><th>الصنف</th><th>المتاح للإرجاع</th><th>صافي سعر الوحدة</th><th>الكمية المرتجعة</th></tr>
          </thead>
          <tbody>
            {items.map((i: any) => (
              <tr key={i.id}>
                <td>{i.productName}</td>
                <td className="num">{qty(i.quantity - i.returnedQty)}</td>
                <td><Money v={i.netUnitPrice} cur={false} /></td>
                <td><Input type="number" min="0" max={i.quantity - i.returnedQty} step="any" value={q[i.id] ?? ''} onChange={(e) => setQ({ ...q, [i.id]: e.target.value })} className="!w-24" /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="grid grid-cols-2 gap-3">
          <Field label="طريقة الاسترداد">
            <Select value={refundMethod} onChange={(e) => setRM(e.target.value as any)}>
              <option value="CASH">رد المبلغ من الخزينة</option>
              {sale.customerId && <option value="CREDIT">خصم من مديونية العميل</option>}
            </Select>
          </Field>
          {refundMethod === 'CASH' && (
            <Field label="من">
              <Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                <option value="">نقدي</option>
                {methods?.filter((m) => m.code !== 'cash').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
          )}
        </div>
        <Field label="سبب المرتجع" required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثال: عبوة تالفة / العميل غيّر رأيه" />
        </Field>
        <div className="text-lg font-bold">قيمة المرتجع: <Money v={refund} /></div>
        <ErrorBox>{err}</ErrorBox>
      </div>
    </Modal>
  );
}

function Approvals() {
  const { can } = useAuth();
  const toast = useToast();
  const prompt = usePrompt();
  const [status, setStatus] = useState('PENDING');
  const { data, loading, reload } = useFetch<any[]>(`/approvals${qs({ status })}`);
  const [openSale, setOpenSale] = useState<number | null>(null);
  const decide = async (a: any, approve: boolean) => {
    const note = await prompt({
      title: approve ? `الموافقة على إلغاء ${a.invoiceNumber}` : `رفض طلب إلغاء ${a.invoiceNumber}`,
      message: approve ? 'سيتم إلغاء الفاتورة وعكس كل حركاتها.' : undefined,
      input: 'ملاحظة (اختيارية)',
      required: false,
      danger: approve,
      confirmText: approve ? 'موافقة وإلغاء' : 'رفض',
    });
    if (note === null) return;
    try {
      await post(`/approvals/${a.id}/${approve ? 'approve' : 'reject'}`, { note });
      toast.ok(approve ? 'تمت الموافقة وإلغاء الفاتورة' : 'تم رفض الطلب');
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  const tone: Record<string, any> = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red' };
  const label: Record<string, string> = { PENDING: 'بانتظار المراجعة', APPROVED: 'تمت الموافقة', REJECTED: 'مرفوض' };
  return (
    <Card actions={<Select value={status} onChange={(e) => setStatus(e.target.value)} className="!w-44"><option value="PENDING">بانتظار المراجعة</option><option value="">الكل</option></Select>} title="طلبات إلغاء الفواتير">
      {loading && !data ? <Spinner /> : !data?.length ? <Empty>لا توجد طلبات</Empty> : (
        <table className="tbl">
          <thead><tr><th>الفاتورة</th><th>القيمة</th><th>مقدم الطلب</th><th>السبب</th><th>التاريخ</th><th>الحالة</th><th /></tr></thead>
          <tbody>
            {data.map((a) => (
              <tr key={a.id}>
                <td><button className="text-brand-700 font-semibold num cursor-pointer" onClick={() => setOpenSale(a.entityId)}>{a.invoiceNumber}</button></td>
                <td><Money v={a.saleTotal} /></td>
                <td>{a.requestedByName}</td>
                <td>{a.reason}</td>
                <td className="text-gray-500">{fdt(a.createdAt)}</td>
                <td><Badge tone={tone[a.status]}>{label[a.status]}</Badge>{a.decidedByName && <div className="text-xs text-gray-500">{a.decidedByName}{a.decisionNote ? ` — ${a.decisionNote}` : ''}</div>}</td>
                <td>
                  {a.status === 'PENDING' && can('sales.void') && (
                    <div className="flex gap-1">
                      <Button size="sm" variant="danger" onClick={() => decide(a, true)}>موافقة</Button>
                      <Button size="sm" variant="outline" onClick={() => decide(a, false)}>رفض</Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {openSale && <SaleDetail id={openSale} onClose={() => setOpenSale(null)} onChanged={reload} />}
    </Card>
  );
}
