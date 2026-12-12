import { useMemo, useState } from 'react';
import { qty } from '../ui';
import { MCard, MError, presetRange, Skeleton, useOverview } from './kit';
import { matches } from '../search';

/** النواقص: المنتجات التي وصلت للحد الأدنى أو نفدت — الأقرب للنفاد أولًا */
export default function Stock() {
  const range = useMemo(() => presetRange('today'), []);
  const { data: d, error, reload } = useOverview(range);
  const [q, setQ] = useState('');
  if (!d && error) return <MError msg={error} onRetry={reload} />;
  if (!d) return <Skeleton rows={6} />;
  const rows = (d.lowStock.rows as any[]).filter((p) => matches(q, p.name, p.sku));
  const out = d.lowStock.rows.filter((p: any) => p.out).length;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-red-50 border border-red-100 p-3.5">
          <div className="text-xs text-red-700 font-semibold">نفدت تمامًا</div>
          <div className="text-2xl font-extrabold text-red-700 num">{out}</div>
        </div>
        <div className="rounded-2xl bg-amber-50 border border-amber-100 p-3.5">
          <div className="text-xs text-amber-800 font-semibold">تحت الحد الأدنى</div>
          <div className="text-2xl font-extrabold text-amber-800 num">{d.lowStock.count}</div>
        </div>
      </div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 ابحث باسم المنتج" className="w-full h-12 rounded-2xl border border-gray-200 bg-white px-4 text-base" />
      <MCard>
        {rows.length === 0 ? (
          <div className="p-6 text-center text-gray-500">{d.lowStock.count ? 'لا نتائج' : '✔ كل المنتجات فوق الحد الأدنى'}</div>
        ) : (
          <div className="divide-y divide-gray-100">
            {rows.map((p) => {
              const pct = p.minStock > 0 ? Math.max(0, Math.min(100, (p.stockQty / p.minStock) * 100)) : 0;
              return (
                <div key={p.id} className="px-4 py-3">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <div className="font-bold truncate">{p.name}</div>
                      <div className="text-[11px] text-gray-500 flex items-center gap-1">
                        {p.color && <span className="inline-block w-2 h-2 rounded-full" style={{ background: p.color }} />}
                        {p.category ?? 'بدون تصنيف'} · <span className="num">{p.sku}</span>
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className={p.out ? 'text-red-600 font-extrabold' : 'text-amber-700 font-extrabold'}>{p.out ? 'نفد' : <span className="num">{qty(p.stockQty)}</span>}</div>
                      <div className="text-[11px] text-gray-500">الحد الأدنى <span className="num">{qty(p.minStock)}</span> {p.unit ?? ''}</div>
                    </div>
                  </div>
                  <div className="h-1.5 rounded-full bg-gray-100 mt-2 overflow-hidden">
                    <div className={p.out ? 'h-full bg-red-500' : 'h-full bg-amber-500'} style={{ width: `${Math.max(pct, 3)}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </MCard>
      {d.lowStock.count > d.lowStock.rows.length && <p className="text-center text-xs text-gray-500">يُعرض أقرب {d.lowStock.rows.length} منتج للنفاد — القائمة الكاملة في برنامج المحل</p>}
    </div>
  );
}
