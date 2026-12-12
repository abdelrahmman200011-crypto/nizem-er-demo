// فواتير الشراء (المندوب) على الموبايل — للمالك (purchases.manage)
import { Link, useParams } from 'react-router-dom';
import { useState } from 'react';
import { qs } from '../api';
import { useLive } from '../live';
import { useAuth } from '../auth';
import { cx, fdt, money, qty, useFetch } from '../ui';
import { Amount, MCard, MError, presetRange, Range, RangePicker, Skeleton } from './kit';

const ST: Record<string, [string, string]> = { RECEIVED: ['مستلمة', 'bg-emerald-100 text-emerald-800'], DRAFT: ['مسودة', 'bg-amber-100 text-amber-800'], REVIEW: ['📥 مستنية أسعارك', 'bg-violet-100 text-violet-800'], CANCELLED: ['ملغاة', 'bg-gray-100 text-gray-500'] };

export default function Purchases() {
  const { can } = useAuth();
  return can('purchases.manage') ? <OwnerPurchases /> : <MyReceipts />;
}

/** العامل: اللي استلمه وحالته — من غير مبالغ */
function MyReceipts() {
  const { data, error, reload } = useFetch<any[]>('/purchases/mine');
  useLive(['purchases'], reload);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-extrabold">📥 البضاعة اللي استلمتها</h1>
        <Link to="/m/purchase/new" className="h-11 px-4 rounded-xl bg-brand-700 text-white font-extrabold flex items-center active:scale-95">
          + استلام
        </Link>
      </div>
      {error ? (
        <MError msg={error} onRetry={reload} />
      ) : !data ? (
        <Skeleton rows={4} />
      ) : (
        <MCard>
          {data.length === 0 ? (
            <div className="p-6 text-center text-gray-500">لسه ما استلمتش بضاعة</div>
          ) : (
            <div className="divide-y divide-gray-100">
              {data.map((p) => (
                <div key={p.id} className="px-4 py-3" data-mine={p.id}>
                  <div className="flex justify-between gap-2">
                    <b className="truncate">{p.supplierName}</b>
                    <span className={cx('text-[11px] rounded-full px-2 py-0.5 shrink-0', p.status === 'REVIEW' ? 'bg-amber-100 text-amber-800' : ST[p.status]?.[1])}>{p.status === 'REVIEW' ? '⏳ عند المالك' : p.status === 'RECEIVED' ? '✔ اتأكدت ودخلت' : ST[p.status]?.[0]}</span>
                  </div>
                  <div className="text-[11px] text-gray-500 num">{p.internalNumber} · {fdt(p.createdAt)}</div>
                  <div className="text-xs text-gray-700 mt-1">{p.items.map((i: any) => `${i.name}: ${i.packSize ? `${qty(i.packs)} ${i.packName}` : `${qty(i.quantity)} قطعة`}`).join(' · ')}</div>
                </div>
              ))}
            </div>
          )}
        </MCard>
      )}
    </div>
  );
}

function OwnerPurchases() {
  const [range, setRange] = useState<Range>(presetRange('month'));
  const { data, error, reload } = useFetch<any[]>(`/purchases${qs({ from: range.from, to: range.to })}`);
  useLive(['purchases'], reload);
  const rec = (data ?? []).filter((p) => p.status === 'RECEIVED');
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-extrabold">🚚 فواتير الشراء</h1>
        <Link to="/m/purchase/new" className="h-11 px-4 rounded-xl bg-brand-700 text-white font-extrabold flex items-center active:scale-95">
          + فاتورة مندوب
        </Link>
      </div>
      <RangePicker value={range} onChange={setRange} />
      {data && (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-white border border-gray-100 p-3.5">
            <div className="text-xs text-gray-500">مشتريات الفترة</div>
            <div className="text-xl font-extrabold">
              <Amount v={rec.reduce((a, p) => a + p.total, 0)} />
            </div>
            <div className="text-[11px] text-gray-500">{rec.length} فاتورة</div>
          </div>
          <div className="rounded-2xl bg-amber-50 border border-amber-100 p-3.5">
            <div className="text-xs text-amber-800">باقي للموردين (من الفترة)</div>
            <div className="text-xl font-extrabold text-amber-900">
              <Amount v={rec.reduce((a, p) => a + p.remaining, 0)} />
            </div>
          </div>
        </div>
      )}
      {!data && error ? (
        <MError msg={error} onRetry={reload} />
      ) : !data ? (
        <Skeleton rows={4} />
      ) : (
        <MCard>
          {data.length === 0 ? (
            <div className="p-6 text-center text-gray-500">لا توجد فواتير شراء في هذه الفترة</div>
          ) : (
            <div className="divide-y divide-gray-100">
              {data.map((p) => (
                <Link key={p.id} to={`/m/purchase/${p.id}`} className="flex justify-between items-center px-4 py-3 active:bg-gray-50" data-purchase-row={p.id}>
                  <div className="min-w-0">
                    <div className="font-bold truncate">
                      {p.supplierName} <span className={cx('text-[11px] rounded-full px-2 py-0.5 ms-1', ST[p.status]?.[1])}>{ST[p.status]?.[0]}</span>
                    </div>
                    <div className="text-[11px] text-gray-500 num">
                      {p.internalNumber}
                      {p.invoiceNumber ? ` · ورقة ${p.invoiceNumber}` : ''} · {fdt(p.createdAt)} · {p.itemsCount} صنف
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <b>
                      <Amount v={p.total} />
                    </b>
                    {p.remaining > 0 && <div className="text-[11px] text-amber-700">باقي {money(p.remaining)}</div>}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </MCard>
      )}
    </div>
  );
}

export function PurchaseDetail() {
  const { id } = useParams();
  const { data: p, error, reload } = useFetch<any>(`/purchases/${id}`);
  if (!p && error) return <MError msg={error} onRetry={reload} />;
  if (!p) return <Skeleton rows={4} />;
  const gross = p.items.reduce((a: number, i: any) => a + i.lineTotal, 0);
  return (
    <div className="space-y-3 pb-6">
      <div className="flex items-center gap-2">
        <Link to="/m/purchases" className="w-10 h-10 rounded-full bg-white border border-gray-200 flex items-center justify-center" aria-label="رجوع">
          →
        </Link>
        <h1 className="text-lg font-extrabold flex-1 truncate">{p.supplier.name}</h1>
        <span className={cx('text-xs rounded-full px-2 py-1 font-bold', ST[p.status]?.[1])}>{ST[p.status]?.[0]}</span>
      </div>
      {p.status === 'REVIEW' && <div className="rounded-2xl bg-violet-50 border border-violet-200 text-violet-900 text-sm font-bold p-3">📥 البضاعة دي استلمها العامل ومستنية أسعار الشراء — افتحها من الكمبيوتر (المشتريات) واكتب الأسعار وأكد.</div>}
      <MCard>
        <div className="p-4 grid grid-cols-2 gap-y-1.5 text-sm">
          <span className="text-gray-500">رقمنا</span>
          <b className="num">{p.internalNumber}</b>
          {p.invoiceNumber && (
            <>
              <span className="text-gray-500">رقم ورقة المندوب</span>
              <b className="num">{p.invoiceNumber}</b>
            </>
          )}
          <span className="text-gray-500">التاريخ</span>
          <b>{fdt(p.receivedAt ?? p.createdAt)}</b>
          <span className="text-gray-500">سجلها</span>
          <b>{p.receivedByName ?? p.userName}</b>
        </div>
        {p.scan && (
          <div className="px-4 pb-4 flex gap-2 flex-wrap">
            {Array.from({ length: p.scan.pages }, (_, i) => (
              <a key={i} href={`/api/invoice-scans/${p.scan.id}/page/${i}`} target="_blank" rel="noreferrer" className="h-10 px-3 rounded-xl bg-sky-50 text-sky-800 text-sm font-bold flex items-center">
                👁 الورقة الأصلية{p.scan.pages > 1 ? ` ${i + 1}` : ''}
              </a>
            ))}
          </div>
        )}
      </MCard>
      <MCard title={`الأصناف (${p.items.length})`}>
        <div className="divide-y divide-gray-100">
          {p.items.map((i: any) => (
            <div key={i.id} className="px-4 py-2.5 text-sm" data-purchase-item>
              <div className="flex justify-between gap-2">
                <b className="truncate">{i.product.name}</b>
                <b className="shrink-0">
                  <Amount v={i.lineTotal} />
                </b>
              </div>
              <div className="text-[11px] text-gray-500">
                {i.packSize ? (
                  <>
                    {qty(i.packs)} {i.packName} ({qty(i.packSize)}) × {money(i.lineTotal / i.packs)} = {qty(i.quantity)} قطعة
                  </>
                ) : (
                  <>
                    {qty(i.quantity)} قطعة × {money(i.unitCost)}
                  </>
                )}
                {i.returnedQty > 0 && <span className="text-amber-700"> · مرتجع {qty(i.returnedQty)}</span>}
              </div>
              {p.status === 'RECEIVED' && (
                <div className="text-[11px] font-bold mt-0.5">
                  {i.toWarehousePacks > 0 && <span className="text-sky-800">🏬 {qty(i.toWarehousePacks)} {i.packName ?? "كرتونة"} للمخزن </span>}
                  {i.quantity - i.toWarehousePacks * (i.packSize ?? 0) > 0.0005 && <span className="text-brand-700">🏪 {qty(i.quantity - i.toWarehousePacks * (i.packSize ?? 0))} قطعة للمحل</span>}
                </div>
              )}
            </div>
          ))}
        </div>
      </MCard>
      <MCard>
        <div className="p-4 space-y-1.5 text-sm">
          {p.discount > 0 && (
            <>
              <div className="flex justify-between">
                <span className="text-gray-600">مجموع الأصناف</span>
                <Amount v={gross} />
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">خصم المورد</span>
                <Amount v={-p.discount} />
              </div>
            </>
          )}
          <div className="flex justify-between text-lg font-extrabold">
            <span>الإجمالي</span>
            <Amount v={p.total} />
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">المدفوع</span>
            <Amount v={p.paid} />
          </div>
          {p.total - p.paid > 0.004 && p.status === 'RECEIVED' && (
            <div className="flex justify-between font-bold text-amber-800">
              <span>باقي للمورد</span>
              <Amount v={p.total - p.paid} />
            </div>
          )}
        </div>
      </MCard>
    </div>
  );
}
