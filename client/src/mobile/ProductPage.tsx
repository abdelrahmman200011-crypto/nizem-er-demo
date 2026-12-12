// صفحة المنتج على الموبايل: الأسعار والعبوات والرصيد في المكانين وآخر الحركات + النقل
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { post } from '../api';
import { useAuth } from '../auth';
import { useLive } from '../live';
import { FirstTip } from '../loc';
import { CategoryBadge, cx, fdt, money, ProductImage, qty, useFetch, useToast } from '../ui';
import { whText } from './Inventory';
import { MCard, MError, Skeleton } from './kit';

const MOVE: Record<string, string> = { OPENING: 'رصيد افتتاحي', PURCHASE: 'مشتريات', PURCHASE_RETURN: 'مرتجع مشتريات', SALE: 'بيع', SALE_RETURN: 'مرتجع', SALE_CANCEL: 'إلغاء بيع', ADJUSTMENT: 'تسوية', COUNT: 'جرد', TRANSFER_IN: 'نقل وارد', TRANSFER_OUT: 'نقل صادر' };

export default function ProductPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const { data: p, error, reload } = useFetch<any>(`/products/${id}`);
  const moves = useFetch<any[]>(can('inventory.view') ? `/products/${id}/movements` : null);
  useLive(['stock'], () => (reload(), moves.reload()));
  const [transfer, setTransfer] = useState(false);

  if (!p && error) return <MError msg={error} onRetry={reload} />;
  if (!p) return <Skeleton rows={4} />;
  const canTransfer = can('inventory.transfer', 'inventory.adjust') && p.packages?.length > 0;

  return (
    <div className="space-y-3 pb-6">
      <div className="flex items-center gap-2">
        <Link to="/m/inventory" className="w-10 h-10 rounded-full bg-white border border-gray-200 flex items-center justify-center" aria-label="رجوع">
          →
        </Link>
        <h1 className="text-lg font-extrabold flex-1 truncate">{p.name}</h1>
        {can('products.manage') && (
          <Link to={`/m/product/${p.id}/edit`} className="h-10 px-4 rounded-xl border border-gray-300 bg-white font-bold flex items-center">
            ✏ تعديل
          </Link>
        )}
      </div>

      <MCard>
        <div className="p-4 flex gap-3">
          <ProductImage path={p.imagePath} color={p.categoryColor} className="w-24 h-24 rounded-2xl shrink-0 bg-gray-50" iconSize={56} />
          <div className="min-w-0 space-y-1">
            {p.categoryName && <CategoryBadge name={p.categoryName} color={p.categoryColor} />}
            <div className="text-2xl font-extrabold text-brand-800 num">
              {money(p.sellingPrice)} <span className="text-xs">ج.م / {p.unitName}</span>
            </div>
            {p.avgCost !== undefined && (
              <div className="text-xs text-gray-600">
                التكلفة <b className="num">{money(p.avgCost)}</b> · هامش <b className="num">{p.sellingPrice > 0 ? (((p.sellingPrice - p.avgCost) / p.sellingPrice) * 100).toFixed(1) : 0}%</b>
              </div>
            )}
            <div className="text-[11px] text-gray-500 num" dir="ltr">
              {p.sku}
              {p.barcode ? ` · ${p.barcode}` : ''}
            </div>
            {!p.isActive && <div className="text-xs font-bold text-red-600">⛔ موقوف</div>}
          </div>
        </div>
      </MCard>

      <div className="grid grid-cols-2 gap-3">
        <div className={cx('rounded-2xl p-3.5 border', p.shopQty <= 0 ? 'bg-red-50 border-red-100' : p.lowStock ? 'bg-amber-50 border-amber-100' : 'bg-white border-gray-100')}>
          <div className="text-xs font-semibold text-gray-600">🏪 المحل</div>
          <div className="text-2xl font-extrabold num">
            {qty(p.shopQty)} <span className="text-xs">{p.unitName}</span>
          </div>
          {p.minStock > 0 && <div className="text-[11px] text-gray-500">الحد الأدنى {qty(p.minStock)}</div>}
        </div>
        <div className="rounded-2xl p-3.5 border bg-sky-50 border-sky-100">
          <div className="text-xs font-semibold text-sky-900">🏬 المخزن</div>
          <div className="text-lg font-extrabold text-sky-900">{whText(p) || "—"}</div>
          {p.warehouseQty > 0 && <div className="text-[11px] text-sky-800">= {qty(p.warehouseQty)} قطعة</div>}
        </div>
      </div>
      <div className="text-xs text-gray-600 px-1">
        الإجمالي <b className="num">{qty(p.stockQty)}</b> {p.unitName}
        {p.stockValue !== undefined && (
          <>
            {' '}
            · القيمة بالتكلفة <b className="num">{money(p.stockValue)}</b> ج.م
          </>
        )}
      </div>

      {canTransfer && (
        <button onClick={() => setTransfer(true)} className="w-full h-14 rounded-2xl bg-sky-600 text-white text-lg font-extrabold active:scale-[0.98]">
          ⇄ نقل بين المخزن والمحل
        </button>
      )}

      {p.packages?.length > 0 && (
        <MCard title="العبوات">
          <div className="divide-y divide-gray-100">
            {p.packages.map((k: any) => (
              <div key={k.id} className="px-4 py-2.5 flex justify-between text-sm">
                <span>
                  <b>
                    {k.name} {qty(k.pieces)} قطعة
                  </b>
                  {k.barcode && <span className="block text-[11px] text-gray-500 num" dir="ltr">{k.barcode}</span>}
                </span>
                <b className="num">
                  {money(k.price)} <span className="text-[10px] text-gray-500">{k.sellPrice != null ? 'سعر خاص' : 'تلقائي'}</span>
                </b>
              </div>
            ))}
          </div>
        </MCard>
      )}

      {moves.data && (
        <MCard title="آخر الحركات">
          {moves.data.length === 0 ? (
            <div className="px-4 pb-4 text-sm text-gray-500">لا توجد حركات</div>
          ) : (
            <div className="divide-y divide-gray-100">
              {moves.data.slice(0, 30).map((m) => (
                <div key={m.id} className="px-4 py-2 flex justify-between items-center text-sm">
                  <div className="min-w-0">
                    <div className="font-bold">
                      {MOVE[m.type] ?? m.type} <span className="text-[11px] text-gray-500 font-normal">{m.location === 'WAREHOUSE' ? 'المخزن' : 'المحل'}</span>
                    </div>
                    <div className="text-[11px] text-gray-500 truncate">
                      {fdt(m.createdAt)} · {m.userName ?? '—'}
                      {m.note ? ` · ${m.note}` : ''}
                    </div>
                  </div>
                  <div className={cx('font-extrabold num shrink-0', m.quantity > 0 ? 'text-brand-700' : 'text-red-600')} dir="ltr">
                    {m.quantity > 0 ? '+' : ''}
                    {qty(m.quantity)}
                    {m.packs ? <span className="block text-[10px] text-gray-500 text-end">{m.packs > 0 ? '+' : ''}{qty(m.packs)} كرتونة ({qty(m.packSize)})</span> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </MCard>
      )}

      {transfer && <TransferSheet p={p} onClose={() => setTransfer(false)} onDone={() => (setTransfer(false), reload(), moves.reload())} />}
    </div>
  );
}

function TransferSheet({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [to, setTo] = useState<'SHOP' | 'WAREHOUSE' | 'OPEN'>('SHOP');
  const allSizes: number[] = [...new Set<number>([...(p.warehouse ?? []).filter((w: any) => w.packs > 0).map((w: any) => w.packSize), ...p.packages.map((k: any) => k.pieces)])].sort((a, b) => a - b);
  const sizes = to === 'OPEN' ? allSizes.filter((z) => z > 1) : allSizes;
  const [size, setSize] = useState<number>((p.warehouse ?? []).find((w: any) => w.packs > 0)?.packSize ?? sizes[0]);
  const [n, setN] = useState(1);
  const [busy, setBusy] = useState(false);
  const [ref] = useState(() => `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const inWh = (p.warehouse ?? []).find((w: any) => w.packSize === size)?.packs ?? 0;
  const max = to === 'WAREHOUSE' ? Math.floor(p.shopQty / size) : inWh;
  const go = async () => {
    setBusy(true);
    try {
      if (to === 'OPEN') await post('/stock/open-pack', { productId: p.id, packSize: size, packs: n, clientRef: ref });
      else await post('/stock/transfer', { productId: p.id, packSize: size, packs: n, to, clientRef: ref });
      toast.ok(to === 'OPEN' ? `اتفتح ${n} — بقوا ${qty(n * size)} قطعة فكة في المخزن` : to === 'SHOP' ? (size === 1 ? `اتنقل ${n} قطعة للمحل` : `اتنقل ${n} كرتونة للمحل = ${qty(n * size)} قطعة`) : `اتنقل ${n} كرتونة للمخزن`);
      onDone();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-xl mx-auto bg-white rounded-t-3xl shadow-2xl p-4 pb-safe space-y-3" role="dialog" aria-label="نقل">
        <h3 className="text-lg font-extrabold">نقل: {p.name}</h3>
        <FirstTip id="transfer" tone="blue">من المخزن للمحل: الكرتونة بتتفتح وتدخل المحل قطع. و«فتح جوه المخزن» = الكرتونة تتفتح وقطعها تفضل في المخزن فكة.</FirstTip>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ['SHOP', '🏬 ← 🏪 للمحل'],
              ['WAREHOUSE', '🏪 ← 🏬 للمخزن'],
              ['OPEN', '📦 فتح جوه المخزن'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} onClick={() => setTo(k)} className={cx('h-12 rounded-xl border-2 font-extrabold', to === k ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-gray-200')}>
              {l}
            </button>
          ))}
        </div>
        <div className="flex gap-2 flex-wrap">
          {sizes.map((z) => (
            <button key={z} onClick={() => setSize(z)} className={cx('h-11 px-4 rounded-xl border-2 font-bold', size === z ? 'border-sky-600 bg-sky-50 text-sky-900' : 'border-gray-200')}>
              {z === 1 ? 'قطع فكة' : `كرتونة ${qty(z)}`}
              {to !== 'WAREHOUSE' && <span className="text-[11px] text-gray-500"> ({qty((p.warehouse ?? []).find((w: any) => w.packSize === z)?.packs ?? 0)})</span>}
            </button>
          ))}
        </div>
        <div className="flex items-stretch gap-2">
          <button onClick={() => setN((x) => Math.max(1, x - 1))} className="w-16 h-16 rounded-2xl bg-gray-100 text-3xl font-bold">
            −
          </button>
          <div className="flex-1 rounded-2xl border-2 border-brand-600 flex flex-col items-center justify-center">
            <span className="text-3xl font-extrabold num">{n}</span>
            <span className="text-[11px] text-gray-500">{size === 1 ? 'قطعة' : `كرتونة = ${qty(n * size)} قطعة`}</span>
          </div>
          <button onClick={() => setN((x) => Math.min(Math.max(1, max), x + 1))} className="w-16 h-16 rounded-2xl bg-gray-100 text-3xl font-bold">
            +
          </button>
        </div>
        <div className="text-xs text-gray-500">المتاح: {qty(max)}</div>
        <button onClick={go} disabled={busy || n < 1 || n > max || !sizes.includes(size)} className="w-full h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold disabled:opacity-40">
          {to === 'OPEN' ? '✔ افتح' : '✔ نقل'}
        </button>
        <button onClick={onClose} className="w-full h-11 text-gray-500 font-bold">
          رجوع
        </button>
      </div>
    </div>
  );
}
