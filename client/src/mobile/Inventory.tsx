// المخزون على الموبايل بالتبويبات: 🏪 المحل (أخضر، بالقطعة) · 🏬 المخزن (أزرق، بالكرتونة) · الكل (للمالك)
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { useLive } from '../live';
import { FirstTip, Loc, LOC, packName, packsText, STATUS, useStoredLoc } from '../loc';
import { cx, money, ProductImage, qty, useFetch } from '../ui';
import { MCard, MError, Skeleton } from './kit';
import { matches } from '../search';

type Filter = 'all' | 'low' | 'out';

/** «3 كرتونة (24) + 2 كرتونة (12)» */
export const whText = (p: any) => packsText(p.warehouse, p.packages);

export default function Inventory() {
  const { can, user } = useAuth();
  const { data, error, reload } = useFetch<any[]>('/products?status=active');
  const { data: cats } = useFetch<any[]>('/categories');
  useLive(['stock'], reload);
  const showCost = can('products.view_cost');
  const showAll = !!user?.isOwner || showCost;
  const [loc, setLoc] = useStoredLoc(`nizem.m.invTab.${user?.id}`, 'SHOP');
  const tab: Loc = !showAll && loc === 'ALL' ? 'SHOP' : loc;
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<number | null>(null);
  const [f, setF] = useState<Filter>('all');

  const whPacks = (p: any) => (p.warehouse ?? []).reduce((a: number, w: any) => a + Math.max(0, w.packs), 0);
  const inWh = (p: any) => p.packages?.length > 0 || whPacks(p) > 0;
  const low = (p: any) => (tab === 'WAREHOUSE' ? p.warehouseMinPacks > 0 && whPacks(p) <= p.warehouseMinPacks : p.lowStock && p.shopQty > 0);
  const out = (p: any) => (tab === 'WAREHOUSE' ? whPacks(p) <= 0 : p.shopQty <= 0);

  const base = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data ?? []).filter((p) => (!cat || p.categoryId === cat) && (!t || (p.barcode ?? '') === t || matches(t, p.name, p.sku, p.barcode)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, q, cat, tab]);
  const rows = base.filter((p) => f === 'all' || (f === 'low' && low(p)) || (f === 'out' && out(p)));
  const nLow = base.filter(low).length;
  const nOut = base.filter(out).length;
  const value = base.reduce((a, p) => a + Math.max(0, tab === 'SHOP' ? p.shopQty : tab === 'WAREHOUSE' ? (p.warehouseQty ?? 0) : p.stockQty) * (p.avgCost ?? 0), 0);

  if (!data && error) return <MError msg={error} onRetry={reload} />;
  const tabs: Loc[] = showAll ? ['SHOP', 'WAREHOUSE', 'ALL'] : ['SHOP', 'WAREHOUSE'];
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-extrabold">📦 المخزون</h1>
        {can('products.manage') && (
          <Link to="/m/product/new" className="h-11 px-4 rounded-xl bg-brand-700 text-white font-extrabold flex items-center active:scale-95">
            + منتج
          </Link>
        )}
      </div>

      <div className={cx('grid gap-1.5 bg-white rounded-2xl p-1.5', showAll ? 'grid-cols-3' : 'grid-cols-2')} role="tablist">
        {tabs.map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} data-loc-tab={k} onClick={() => (setLoc(k), setF('all'))} className={cx('h-11 rounded-xl font-extrabold text-sm', tab === k ? LOC[k].solid : 'text-gray-500')}>
            {LOC[k].icon} {LOC[k].label}
          </button>
        ))}
      </div>

      {tab === 'SHOP' && <FirstTip id="inv.shop">المحل = اللي على الرفوف بالقطعة. لو منتج قل، شوف المخزن وانقله.</FirstTip>}
      {tab === 'WAREHOUSE' && <FirstTip id="inv.wh" tone="blue">المخزن = الكراتين المقفولة. الرقم بين القوسين = عدد القطع في الكرتونة.</FirstTip>}

      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 ابحث بالاسم أو الكود أو الباركود" className="w-full h-12 rounded-2xl border border-gray-200 bg-white px-4 text-base" />
      {tab !== 'ALL' && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
          <button onClick={() => setF('all')} className={cx('shrink-0 h-9 px-4 rounded-full text-sm font-bold border', f === 'all' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200')}>
            الكل ({base.length})
          </button>
          <button onClick={() => setF('low')} className={cx('shrink-0 h-9 px-4 rounded-full text-sm font-bold border', f === 'low' ? 'bg-orange-500 text-white border-orange-500' : 'bg-white border-orange-300 text-orange-800')}>
            ناقص ({nLow})
          </button>
          <button onClick={() => setF('out')} className={cx('shrink-0 h-9 px-4 rounded-full text-sm font-bold border', f === 'out' ? 'bg-red-600 text-white border-red-600' : 'bg-white border-red-300 text-red-800')}>
            {tab === 'WAREHOUSE' ? 'فاضي' : 'خلص'} ({nOut})
          </button>
        </div>
      )}
      {cats && cats.length > 0 && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
          <button onClick={() => setCat(null)} className={cx('shrink-0 h-8 px-3 rounded-full text-xs font-bold border', !cat ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-gray-200')}>
            كل التصنيفات
          </button>
          {cats.map((c) => (
            <button key={c.id} onClick={() => setCat(c.id)} className={cx('shrink-0 h-8 px-3 rounded-full text-xs font-bold border', cat === c.id ? 'text-white' : 'bg-white border-gray-200')} style={cat === c.id ? { background: c.color, borderColor: c.color } : undefined}>
              {c.name}
            </button>
          ))}
        </div>
      )}
      {data && showCost && value > 0 && (
        <div className="text-xs text-gray-600">
          قيمة {tab === 'ALL' ? 'المخزون كله' : LOC[tab].label} بالتكلفة <b className="num">{money(value)}</b> ج.م
        </div>
      )}

      {!data ? (
        <Skeleton rows={6} />
      ) : (
        <MCard className={cx('border-2', LOC[tab].border)}>
          {rows.length === 0 ? (
            <div className="p-6 text-center text-gray-500">{tab === 'WAREHOUSE' && !base.length ? 'مفيش منتجات ليها كرتونة — أضف العبوات من تعديل المنتج' : 'لا توجد منتجات'}</div>
          ) : (
            <div className="divide-y divide-gray-100">
              {rows.slice(0, 300).map((p) => {
                const shopSt = p.shopQty <= 0 ? 'out' : p.lowStock ? 'low' : null;
                const canMove = can('inventory.transfer', 'inventory.adjust') && whPacks(p) > 0 && !!shopSt;
                return (
                  <Link key={p.id} to={`/m/product/${p.id}`} className="flex items-center gap-3 px-3 py-2.5 active:bg-gray-50" data-product-row={p.id}>
                    <ProductImage path={p.imagePath} color={p.categoryColor} className="w-11 h-11 rounded-xl shrink-0 bg-gray-50" iconSize={28} />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold truncate text-sm">{p.name}</div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {tab === 'SHOP' && (shopSt === 'out' && !whPacks(p) ? 'اطلب من المندوب' : whText(p) ? `في المخزن ${whText(p)}` : `${money(p.sellingPrice)} ج.م`)}
                        {tab === 'WAREHOUSE' && `= ${qty(p.warehouseQty ?? 0)} قطعة · المحل ${qty(p.shopQty)}${shopSt === 'low' ? ' ناقص' : shopSt === 'out' ? ' خلص' : ''}`}
                        {tab === 'ALL' && `الإجمالي ${qty(p.stockQty)} قطعة${p.stockValue !== undefined ? ` · ${money(p.stockValue)} ج.م` : ''}`}
                      </div>
                    </div>
                    <div className="shrink-0 text-end space-y-1">
                      {tab === 'SHOP' && <span className={cx('block rounded-lg px-2.5 py-1 text-sm font-extrabold', shopSt ? STATUS[shopSt] : LOC.SHOP.pill)}>{shopSt === 'out' ? 'خلص' : `${qty(p.shopQty)} قطعة${shopSt === 'low' ? ' · ناقص' : ''}`}</span>}
                      {tab === 'WAREHOUSE' &&
                        ((p.warehouse ?? []).filter((w: any) => w.packs).length ? (
                          (p.warehouse ?? [])
                            .filter((w: any) => w.packs)
                            .map((w: any) => (
                              <span key={w.packSize} className={cx('block rounded-lg px-2.5 py-1 text-sm font-extrabold', low(p) ? STATUS.low : LOC.WAREHOUSE.pill)}>
                                {qty(w.packs)} {packName(p.packages, w.packSize)} ({qty(w.packSize)})
                              </span>
                            ))
                        ) : (
                          <span className={cx('block rounded-lg px-2.5 py-1 text-sm font-extrabold', STATUS.none)}>فاضي</span>
                        ))}
                      {tab === 'ALL' && (
                        <>
                          <span className={cx('block rounded-lg px-2 py-0.5 text-xs font-extrabold', shopSt ? STATUS[shopSt] : LOC.SHOP.pill)}>🏪 {qty(p.shopQty)}</span>
                          {whPacks(p) > 0 && <span className={cx('block rounded-lg px-2 py-0.5 text-xs font-extrabold', LOC.WAREHOUSE.pill)}>🏬 {qty(whPacks(p))} ك</span>}
                        </>
                      )}
                      {canMove && tab !== 'ALL' && <span className="block rounded-lg bg-blue-600 text-white text-[11px] font-bold px-2 py-0.5 text-center">⇄ انقل</span>}
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </MCard>
      )}
      {rows.length > 300 && <p className="text-center text-xs text-gray-500">يُعرض أول 300 — استخدم البحث</p>}
    </div>
  );
}
