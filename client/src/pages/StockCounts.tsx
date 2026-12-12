import { useMemo, useState } from 'react';
import { post, put } from '../api';
import { FirstTip } from '../loc';
import { Badge, Button, Card, Empty, Field, fdt, Input, Modal, PageHeader, qty, Select, Spinner, Money, useFetch, usePrompt, useToast } from '../ui';
import { matches } from '../search';

const ST: Record<string, [string, any]> = { DRAFT: ['جارٍ', 'amber'], SUBMITTED: ['بانتظار الاعتماد', 'blue'], APPROVED: ['معتمد', 'green'], CANCELLED: ['ملغى', 'red'] };

export default function StockCounts() {
  const toast = useToast();
  const { data, loading, reload } = useFetch<any[]>('/stock-counts');
  const { data: cats } = useFetch<any[]>('/categories');
  const [open, setOpen] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [cat, setCat] = useState('');
  const [loc, setLoc] = useState<'SHOP' | 'WAREHOUSE'>('SHOP');
  const create = async () => {
    try {
      const r = await post('/stock-counts', { categoryId: cat || null, location: loc });
      setCreating(false);
      reload();
      setOpen(r.id);
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <>
      <PageHeader title="الجرد" sub="رصيد النظام يُثبَّت لحظة عدّ كل صنف، والفروق لا تغيّر المخزون إلا بعد الاعتماد — ويمكن العدّ بمسح الباركود من الموبايل" actions={<Button onClick={() => setCreating(true)}>+ جرد جديد</Button>} />
      <FirstTip id="counts">اختار المكان: <b className="text-green-800">🏪 المحل</b> بيتعد بالقطعة، و<b className="text-blue-800">🏬 المخزن</b> بيتعد بالكرتونة المقفولة. المخزون مش بيتغير غير لما تعتمد الجرد.</FirstTip>
      <Card>
        {loading && !data ? <Spinner /> : !data?.length ? <Empty>لم يتم أي جرد بعد</Empty> : (
          <table className="tbl">
            <thead><tr><th>رقم</th><th>تاريخ البدء</th><th>تم العدّ</th><th>بواسطة</th><th>الحالة</th><th>الاعتماد</th><th /></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td className="num">#{c.id} <span className="text-xs text-gray-500">{c.location === 'WAREHOUSE' ? 'مخزن' : 'محل'}</span></td>
                  <td>{fdt(c.countDate)}</td>
                  <td className="num">{c.countedCount ?? 0} / {c.itemsCount}</td>
                  <td>{c.createdByName}</td>
                  <td><Badge tone={ST[c.status][1]}>{ST[c.status][0]}</Badge></td>
                  <td>{c.approvedByName ? `${c.approvedByName} — ${fdt(c.approvedAt)}` : '—'}</td>
                  <td><Button size="sm" variant="ghost" onClick={() => setOpen(c.id)}>فتح</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Modal open={creating} onClose={() => setCreating(false)} title="بدء جرد جديد" size="sm" footer={<Button onClick={create}>بدء الجرد</Button>}>
        <Field label="المكان">
          <Select value={loc} onChange={(e) => setLoc(e.target.value as any)}>
            <option value="SHOP">المحل (العدّ بالقطعة)</option>
            <option value="WAREHOUSE">المخزن (العدّ بالكرتونة)</option>
          </Select>
        </Field>
        <Field label="نطاق الجرد">
          <Select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">كل المنتجات النشطة</option>
            {cats?.map((c) => <option key={c.id} value={c.id}>تصنيف: {c.name}</option>)}
          </Select>
        </Field>
      </Modal>
      {open && <CountSheet id={open} onClose={() => (setOpen(null), reload())} />}
    </>
  );
}

function CountSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const toast = useToast();
  const prompt = usePrompt();
  const { data, reload } = useFetch<any>(`/stock-counts/${id}`);
  const [vals, setVals] = useState<Record<number, string>>({});
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = !!data?.canEdit;
  const val = (it: any) => (vals[it.id] !== undefined ? vals[it.id] : it.actualQty ?? '');

  const items = useMemo(() => {
    const t = q.trim();
    return (data?.items ?? []).filter((i: any) => !t || (i.product.barcode ?? '') === t || matches(t, i.product.name, i.product.sku));
  }, [data, q]);
  const counted = (data?.items ?? []).filter((i: any) => val(i) !== '').length;
  const showCost = (data?.items ?? []).some((i: any) => i.product.avgCost !== undefined);
  const diffValue = (data?.items ?? []).reduce((a: number, i: any) => (val(i) === '' ? a : a + (Number(val(i)) - i.systemQty) * (i.packSize ?? 1) * (i.product.avgCost ?? 0)), 0);

  const save = async () => {
    setBusy(true);
    try {
      await put(`/stock-counts/${id}/items`, { items: Object.entries(vals).map(([k, v]) => ({ id: Number(k), actualQty: v === '' ? null : Number(v) })) });
      setVals({});
      await reload();
      toast.ok('تم حفظ الكميات');
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };
  const approve = async () => {
    if (Object.keys(vals).length) await save();
    const ok = await prompt({ title: 'اعتماد الجرد', message: `سيتم تسجيل حركات جرد لكل صنف به فرق (${counted} صنف تم عدّه). الأصناف التي لم تُعدّ لن تتغير. لا يمكن التراجع.`, confirmText: 'اعتماد' });
    if (ok === null) return;
    try {
      const r = await post(`/stock-counts/${id}/approve`);
      toast.ok(`تم اعتماد الجرد — ${r.adjusted} صنف تمت تسويته`);
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  const submit = async () => {
    if (Object.keys(vals).length) await save();
    try {
      await post(`/stock-counts/${id}/submit`);
      toast.ok('تم إرسال الجرد لصاحب المحل للاعتماد');
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  const reopen = async () => {
    await post(`/stock-counts/${id}/reopen`).then(() => reload(), toast.err);
  };
  const cancel = async () => {
    if ((await prompt({ title: 'إلغاء الجرد؟', danger: true, confirmText: 'إلغاء الجرد' })) === null) return;
    await post(`/stock-counts/${id}/cancel`).catch(toast.err);
    onClose();
  };

  return (
    <Modal open onClose={onClose} size="xl" title={`جرد #${id}`} footer={editable && <><Button variant="ghost" className="text-red-600" onClick={cancel}>إلغاء الجرد</Button>{data?.status === 'SUBMITTED' && data?.canApprove && <Button variant="ghost" onClick={reopen}>إعادة فتح للعدّ</Button>}<Button variant="outline" onClick={save} loading={busy} disabled={!Object.keys(vals).length}>حفظ</Button>{data?.status === 'DRAFT' && !data?.canApprove && <Button onClick={submit}>إرسال للاعتماد</Button>}{data?.canApprove && <Button onClick={approve}>اعتماد الجرد</Button>}</>}>
      {!data ? <Spinner /> : (
        <>
          <div className="flex flex-wrap gap-4 items-center mb-3">
            <Input placeholder="ابحث أو امسح الباركود" value={q} onChange={(e) => setQ(e.target.value)} className="!w-72" autoFocus />
            <span className="text-sm">{data.location === 'WAREHOUSE' ? 'جرد المخزن (بالكرتونة)' : 'جرد المحل (بالقطعة)'} · تم عدّ <b>{counted}</b> من {data.items.length}</span>
            {showCost && <span className="text-sm">قيمة الفروق بالتكلفة: <Money v={diffValue} /></span>}
            {data.status !== 'DRAFT' && <Badge tone={ST[data.status]?.[1]}>{ST[data.status]?.[0]}</Badge>}
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            <table className="tbl">
              <thead><tr><th>المنتج</th><th>رصيد النظام عند العدّ</th><th>الكمية الفعلية</th><th>الفرق</th></tr></thead>
              <tbody>
                {items.map((it: any) => {
                  const v = val(it);
                  const diff = v === '' ? null : Number(v) - it.systemQty;
                  return (
                    <tr key={it.id}>
                      <td>
                        {it.product.name} <span className="text-xs text-gray-400 num">{it.product.sku}</span>
                        {it.packSize ? <span className="text-xs font-bold text-brand-700"> · كرتونة {qty(it.packSize)}</span> : null}
                      </td>
                      <td className="num">{qty(it.systemQty)}</td>
                      <td>{editable ? <Input type="number" min="0" step={it.packSize ? '1' : 'any'} value={v} onChange={(e) => setVals({ ...vals, [it.id]: e.target.value })} className="!w-28" /> : <span className="num">{it.actualQty ?? '—'}</span>}</td>
                      <td>{diff === null ? '—' : <span className={`num font-bold ${diff > 0 ? 'text-brand-700' : diff < 0 ? 'text-red-600' : 'text-gray-400'}`}>{diff > 0 ? '+' : ''}{qty(diff)}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
