import { useEffect, useState } from 'react';
import { post, qs } from '../api';
import { useAuth } from '../auth';
import { Button, Card, Empty, ErrorBox, ExportButtons, Field, fdt, Input, Modal, Money, money, PageHeader, Select, Spinner, Stat, Tabs, Textarea, today, useFetch, usePrompt, useToast, cx } from '../ui';

export default function Cash() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'day' | 'closing' | 'history'>(can('cashbox.view') ? 'day' : 'closing');
  return (
    <>
      <PageHeader title="الخزينة وإغلاق اليوم" sub="صافي النقدية = ما دخل − ما خرج، وهو ليس الربح" />
      <Tabs
        tabs={[
          { key: 'day', label: 'حركة الخزينة اليومية', hidden: !can('cashbox.view') },
          { key: 'closing', label: 'إغلاق اليوم', hidden: !can('shifts.manage') },
          { key: 'history', label: 'سجل الإغلاقات', hidden: !can('shifts.manage', 'reports.financial') },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'day' && <DayView />}
      {tab === 'closing' && <Closing onDone={() => setTab('history')} />}
      {tab === 'history' && <History />}
    </>
  );
}

function useBoxes() {
  const { data } = useFetch<any[]>('/cashboxes');
  return data ?? [];
}

function DayView() {
  const { can } = useAuth();
  const boxes = useBoxes();
  const [date, setDate] = useState(today());
  const [box, setBox] = useState('');
  useEffect(() => {
    if (boxes.length && !box) setBox(String(boxes.find((b) => b.isCash)?.id ?? boxes[0].id));
  }, [boxes, box]);
  const { data, loading, reload } = useFetch<any>(box ? `/cash/day${qs({ date, cashboxId: box })}` : null);
  const [mv, setMv] = useState<null | 'WITHDRAWAL' | 'DEPOSIT' | 'TRANSFER'>(null);
  return (
    <>
      <div className="flex flex-wrap gap-2 items-center justify-between mb-4 no-print">
        <div className="flex gap-2">
          <Select value={box} onChange={(e) => setBox(e.target.value)} className="!w-64">
            {boxes.map((b) => <option key={b.id} value={b.id}>{b.name} — الرصيد الحالي {money(b.balance)}</option>)}
          </Select>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!w-44" />
        </div>
        {can('cashbox.manage') && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setMv('DEPOSIT')}>+ إيداع</Button>
            <Button variant="outline" onClick={() => setMv('WITHDRAWAL')}>− سحب شخصي</Button>
            <Button variant="outline" onClick={() => setMv('TRANSFER')}>⇄ تحويل بين الخزائن</Button>
          </div>
        )}
      </div>
      {loading && !data ? <Spinner /> : data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
            <Stat label="رصيد بداية اليوم" value={<Money v={data.opening} />} />
            <Stat label="المقبوضات" value={<Money v={data.receipts} />} tone="green" sub="مبيعات + تحصيل + إيداع" />
            <Stat label="المدفوعات" value={<Money v={data.payments} />} tone="amber" sub="موردون + مرتجعات" />
            <Stat label="المصروفات" value={<Money v={data.expenses} />} tone="amber" />
            <Stat label="السحوبات الشخصية" value={<Money v={data.withdrawals} />} tone="red" />
            <Stat label="رصيد نهاية اليوم" value={<Money v={data.closing} />} tone="blue" />
          </div>
          <Card title="الحركات" actions={<ExportButtons filename={`cash-${date}`} rows={data.rows.map((r: any) => ({ ...r, createdAt: fdt(r.createdAt) }))} columns={[{ key: 'createdAt', label: 'الوقت' }, { key: 'typeName', label: 'النوع' }, { key: 'amount', label: 'المبلغ' }, { key: 'note', label: 'البيان' }, { key: 'userName', label: 'المستخدم' }]} />}>
            {!data.rows.length ? <Empty>لا توجد حركات في هذا اليوم</Empty> : (
              <table className="tbl">
                <thead><tr><th>الوقت</th><th>النوع</th><th>داخل</th><th>خارج</th><th>البيان</th><th>المستخدم</th></tr></thead>
                <tbody>
                  {data.rows.map((r: any) => (
                    <tr key={r.id}>
                      <td className="text-gray-500">{fdt(r.createdAt)}</td>
                      <td>{r.typeName}</td>
                      <td>{r.amount > 0 ? <Money v={r.amount} className="text-brand-700" /> : ''}</td>
                      <td>{r.amount < 0 ? <Money v={-r.amount} className="text-red-600" /> : ''}</td>
                      <td className="text-sm">{r.note}</td>
                      <td>{r.userName}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><td colSpan={2}>الإجمالي</td><td><Money v={data.totalIn} /></td><td><Money v={data.totalOut} /></td><td colSpan={2} /></tr></tfoot>
              </table>
            )}
          </Card>
        </>
      )}
      {mv && <MoveModal type={mv} boxes={boxes} cashboxId={box} onClose={() => setMv(null)} onDone={() => (setMv(null), reload())} />}
    </>
  );
}

function MoveModal({ type, boxes, cashboxId, onClose, onDone }: { type: 'WITHDRAWAL' | 'DEPOSIT' | 'TRANSFER'; boxes: any[]; cashboxId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [from, setFrom] = useState(cashboxId);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const title = { WITHDRAWAL: 'سحب شخصي للمالك', DEPOSIT: 'إيداع / رأس مال', TRANSFER: 'تحويل بين الخزائن' }[type];
  const submit = async () => {
    try {
      await post('/cash/movements', { type, cashboxId: Number(from), toCashboxId: to ? Number(to) : null, amount: Number(amount), note });
      toast.ok('تم التسجيل');
      onDone();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal open onClose={onClose} title={title} size="sm" footer={<Button onClick={submit} disabled={!(Number(amount) > 0)}>تسجيل</Button>}>
      <div className="space-y-3">
        <Field label={type === 'DEPOSIT' ? 'إلى' : 'من'}><Select value={from} onChange={(e) => setFrom(e.target.value)}>{boxes.map((b) => <option key={b.id} value={b.id}>{b.name} ({money(b.balance)})</option>)}</Select></Field>
        {type === 'TRANSFER' && <Field label="إلى"><Select value={to} onChange={(e) => setTo(e.target.value)}><option value="">اختر</option>{boxes.filter((b) => String(b.id) !== from).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>}
        <Field label="المبلغ"><Input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
        <Field label="البيان"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {type === 'WITHDRAWAL' && <p className="text-xs text-gray-500">السحب الشخصي يخفض النقدية لكنه ليس مصروفًا تشغيليًا ولا يؤثر على الربح.</p>}
        <ErrorBox>{err}</ErrorBox>
      </div>
    </Modal>
  );
}

/** UC-08: إغلاق يوم العمل */
function Closing({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const prompt = usePrompt();
  const boxes = useBoxes();
  const [box, setBox] = useState('');
  useEffect(() => {
    if (boxes.length && !box) setBox(String(boxes.find((b) => b.isCash)?.id ?? boxes[0].id));
  }, [boxes, box]);
  const { data: p, reload } = useFetch<any>(box ? `/cash/closing/preview${qs({ cashboxId: box })}` : null);
  const [actual, setActual] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const diff = actual === '' || !p ? null : Math.round((Number(actual) - p.expected) * 100) / 100;

  const submit = async () => {
    setErr('');
    const ok = await prompt({ title: 'تأكيد إغلاق اليوم', message: <>الرصيد المتوقع <b>{money(p.expected)}</b> — الفعلي <b>{money(Number(actual))}</b>{diff ? <> — {diff < 0 ? 'عجز' : 'زيادة'} <b>{money(Math.abs(diff))}</b> سيُسجَّل كحركة خزينة</> : ' — مطابق ✔'}</>, confirmText: 'إغلاق اليوم' });
    if (ok === null) return;
    try {
      await post('/cash/closing', { cashboxId: Number(box), actualAmount: Number(actual), reason: reason || null });
      toast.ok('تم إغلاق اليوم وتوثيقه');
      setActual('');
      setReason('');
      reload();
      onDone();
    } catch (e: any) {
      setErr(e.message);
    }
  };

  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card title="ملخص الفترة">
        {!p ? <Spinner /> : (
          <div className="p-4 space-y-3">
            <Select value={box} onChange={(e) => setBox(e.target.value)}>{boxes.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
            <div className="text-sm text-gray-500">من {fdt(p.since)} حتى الآن{p.lastClosing && ` — آخر إغلاق ${fdt(p.lastClosing.closedAt)}`}</div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-gray-50 p-2"><div className="text-xs text-gray-500">عدد الفواتير</div><b className="text-lg">{p.salesCount}</b></div>
              <div className="rounded-lg bg-gray-50 p-2"><div className="text-xs text-gray-500">إجمالي المبيعات</div><b><Money v={p.salesTotal} /></b></div>
              <div className="rounded-lg bg-gray-50 p-2"><div className="text-xs text-gray-500">منها آجل</div><b><Money v={p.salesCredit} /></b></div>
            </div>
            <table className="tbl">
              <tbody>
                <tr><td>رصيد البداية</td><td><Money v={p.opening} /></td></tr>
                {p.byType.map((t: any) => <tr key={t.type}><td>{t.typeName}</td><td><Money v={t.amount} className={t.amount < 0 ? 'text-red-600' : 'text-brand-700'} /></td></tr>)}
              </tbody>
              <tfoot><tr><td>الرصيد المتوقع في الخزينة</td><td><Money v={p.expected} className="text-lg" /></td></tr></tfoot>
            </table>
          </div>
        )}
      </Card>
      <Card title="عدّ النقدية والإغلاق">
        {p && (
          <div className="p-4 space-y-4">
            <Field label="النقدية الموجودة فعليًا في الدرج" required>
              <Input type="number" min="0" step="0.01" value={actual} onChange={(e) => setActual(e.target.value)} className="!text-2xl !py-3 font-bold" autoFocus />
            </Field>
            {diff !== null && (
              <div className={cx('rounded-xl p-4 text-center text-lg font-bold', diff === 0 ? 'bg-brand-50 text-brand-800' : diff < 0 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800')}>
                {diff === 0 ? '✔ مطابق تمامًا' : diff < 0 ? `عجز ${money(-diff)} ج.م` : `زيادة ${money(diff)} ج.م`}
              </div>
            )}
            {diff !== null && diff !== 0 && (
              <Field label="سبب العجز / الزيادة" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            )}
            <ErrorBox>{err}</ErrorBox>
            <Button size="lg" className="w-full" onClick={submit} disabled={actual === '' || (!!diff && reason.trim().length < 3)}>إغلاق اليوم</Button>
          </div>
        )}
      </Card>
    </div>
  );
}

function History() {
  const { data, loading } = useFetch<any[]>('/cash/closings');
  return (
    <Card>
      {loading && !data ? <Spinner /> : !data?.length ? <Empty>لا توجد إغلاقات مسجلة</Empty> : (
        <table className="tbl">
          <thead><tr><th>وقت الإغلاق</th><th>الخزينة</th><th>بواسطة</th><th>المبيعات</th><th>البداية</th><th>داخل</th><th>خارج</th><th>المتوقع</th><th>الفعلي</th><th>الفرق</th><th>السبب</th></tr></thead>
          <tbody>
            {data.map((c) => (
              <tr key={c.id}>
                <td>{fdt(c.closedAt)}</td>
                <td>{c.cashboxName}</td>
                <td>{c.userName}</td>
                <td><Money v={c.salesTotal} cur={false} /> <span className="text-xs text-gray-500">({c.salesCount})</span></td>
                <td><Money v={c.openingAmount} cur={false} /></td>
                <td><Money v={c.totalIn} cur={false} /></td>
                <td><Money v={c.totalOut} cur={false} /></td>
                <td><Money v={c.expectedAmount} cur={false} /></td>
                <td><Money v={c.closingAmount} cur={false} /></td>
                <td><Money v={c.difference} cur={false} className={c.difference === 0 ? 'text-brand-700' : 'font-bold'} /></td>
                <td className="text-sm">{c.diffReason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
