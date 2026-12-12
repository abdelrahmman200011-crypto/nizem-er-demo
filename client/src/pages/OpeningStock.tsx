// «الرصيد الأول»: مرة واحدة في الأول — اكتب الموجود فعلًا في المحل (قطع) وفي المخزن (كراتين + قطع فكة).
// البرنامج بيسجل الفرق كحركة «رصيد أول مدة» (من غير فلوس)، وبعد كده الكميات بتتغير بالبيع والشراء والنقل بس.
import { useMemo, useState } from 'react';
import { post } from '../api';
import { FirstTip } from '../loc';
import { Button, Card, cx, Empty, Input, PageHeader, qty, Spinner, useFetch, usePrompt, useToast } from '../ui';
import { matches } from '../search';

type Row = { shop: string; wh: Record<number, string> };

export default function OpeningStock() {
  const toast = useToast();
  const prompt = usePrompt();
  const { data: products, loading, reload } = useFetch<any[]>('/products?status=active');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Record<number, Row>>({});
  const [busy, setBusy] = useState(false);

  /** أحجام المخزن لكل منتج: عبواته + اللي موجود فعلًا + القطع الفكة */
  const sizesOf = (p: any): number[] => [...new Set<number>([...(p.packages ?? []).map((k: any) => k.pieces), ...(p.warehouse ?? []).map((w: any) => w.packSize), 1])].sort((a, b) => b - a);
  const cur = (p: any, size: number) => (p.warehouse ?? []).find((w: any) => w.packSize === size)?.packs ?? 0;
  const rowOf = (p: any): Row => rows[p.id] ?? { shop: String(p.shopQty ?? 0), wh: Object.fromEntries(sizesOf(p).map((z) => [z, String(cur(p, z))])) };
  const setRow = (p: any, patch: Partial<Row>) => setRows((r) => ({ ...r, [p.id]: { ...rowOf(p), ...patch } }));

  const list = useMemo(() => (products ?? []).filter((p) => p.barcode === q.trim() || matches(q, p.name, p.sku)), [products, q]);
  const changed = (products ?? []).filter((p) => {
    const r = rows[p.id];
    if (!r) return false;
    return Number(r.shop) !== p.shopQty || sizesOf(p).some((z) => Number(r.wh[z] ?? 0) !== cur(p, z));
  });

  const save = async () => {
    for (const p of changed) {
      const r = rows[p.id];
      if (!(Number(r.shop) >= 0) || sizesOf(p).some((z) => !(Number(r.wh[z] ?? 0) >= 0) || Number(r.wh[z] ?? 0) % 1)) return toast.err(`راجع أرقام «${p.name}»`);
    }
    const ok = await prompt({ title: 'تسجيل الرصيد الأول', message: `هيتسجل الموجود فعلًا لـ ${changed.length} منتج.\nالفرق بيتسجل «رصيد أول مدة» من غير ما يأثر على الخزنة.`, confirmText: 'تسجيل' });
    if (ok === null) return;
    setBusy(true);
    try {
      const r = await post<{ changed: number }>('/stock/initial', {
        items: changed.map((p) => ({ productId: p.id, shopQty: Number(rows[p.id].shop), warehouse: sizesOf(p).map((z) => ({ packSize: z, packs: Number(rows[p.id].wh[z] ?? 0) })) })),
      });
      toast.ok(`اتسجل الرصيد — ${r.changed} تغيير`);
      setRows({});
      reload();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="📝 الرصيد الأول" sub="مرة واحدة في الأول: اكتب الموجود فعلًا في المحل والمخزن" actions={<Button onClick={save} loading={busy} disabled={!changed.length} data-save-initial>حفظ ({changed.length})</Button>} />
      <FirstTip id="opening.stock">
        عدّ اللي عندك واكتبه: <b className="text-green-800">🏪 المحل بالقطعة</b>، و<b className="text-blue-800">🏬 المخزن</b> بالكرتونة (وأي قطع فكة في المخزن في خانتها). اللي مش هتغيره يفضل زي ما هو. بعد كده الكميات بتتغير لوحدها بالبيع والشراء والنقل.
      </FirstTip>
      <Card>
        <div className="p-3 border-b border-gray-100">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث باسم المنتج أو امسح الباركود" />
        </div>
        {loading && !products ? (
          <Spinner />
        ) : !list.length ? (
          <Empty />
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>المنتج</th>
                  <th className="text-green-800">🏪 المحل (قطعة)</th>
                  <th className="text-blue-800">🏬 المخزن</th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => {
                  const r = rowOf(p);
                  const dirty = changed.includes(p);
                  return (
                    <tr key={p.id} className={cx(dirty && 'bg-amber-50')} data-initial={p.id}>
                      <td className="font-semibold">{p.name}</td>
                      <td>
                        <Input type="number" min="0" step="any" value={r.shop} onChange={(e) => setRow(p, { shop: e.target.value })} className="!w-24" aria-label="المحل" />
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-2">
                          {sizesOf(p).map((z) => (
                            <label key={z} className="inline-flex items-center gap-1 text-xs text-blue-900">
                              <Input type="number" min="0" step="1" value={r.wh[z] ?? '0'} onChange={(e) => setRow(p, { wh: { ...r.wh, [z]: e.target.value } })} className="!w-16" aria-label={`المخزن ${z}`} />
                              {z === 1 ? 'قطعة فكة' : `${(p.packages ?? []).find((k: any) => k.pieces === z)?.name ?? 'كرتونة'} (${qty(z)})`}
                            </label>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
