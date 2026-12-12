// «اعرف السعر»: امسح الباركود أو اكتب الاسم ← السعر بالقطعة والعبوة وسعر الجملة والكمية في المحل والمخزن.
// المالك (products.view_cost) بيشوف كمان التكلفة والمكسب، وجدول «أقل مكسب» عشان يعرف فين بيكسب وفين لأ.
import { KeyboardEvent, useMemo, useRef, useState } from 'react';
import { get, qs } from '../api';
import { useAuth } from '../auth';
import { LocBadge, packsText } from '../loc';
import { Card, cx, Empty, Input, money, PageHeader, qty, Spinner, useFetch, useToast } from '../ui';
import { matches } from '../search';

const pct = (sell: number, cost: number) => (cost > 0 ? Math.round(((sell - cost) / cost) * 100) : null);

export default function PriceCheck() {
  const { can } = useAuth();
  const toast = useToast();
  const showCost = can('products.view_cost');
  const { data: products, loading } = useFetch<any[]>('/products?status=active');
  const [term, setTerm] = useState('');
  const [sel, setSel] = useState<any | null>(null);
  const [sort, setSort] = useState<'low' | 'high'>('low');
  const box = useRef<HTMLInputElement>(null);

  const hits = useMemo(() => {
    const t = term.trim();
    if (!t) return [];
    return (products ?? []).filter((p) => p.barcode === t || p.sku === t || matches(t, p.name, p.sku)).slice(0, 10);
  }, [term, products]);

  const pick = (p: any) => {
    setSel(p);
    setTerm('');
    box.current?.focus();
  };
  const onKey = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const t = term.trim();
    if (!t) return;
    if (hits.length === 1) return pick(hits[0]);
    try {
      const r = await get<any>(`/products/scan${qs({ code: t })}`);
      if (r.found) return pick(products?.find((p) => p.id === r.product.id) ?? r.product);
    } catch {
      /* */
    }
    if (!hits.length) toast.err('مش لاقي المنتج ده');
  };

  const cost = (p: any) => (p.avgCost > 0 ? p.avgCost : p.purchasePrice ?? 0);
  const ranked = useMemo(() => {
    if (!showCost) return [];
    return (products ?? [])
      .filter((p) => cost(p) > 0 && p.sellingPrice > 0)
      .map((p) => ({ p, profit: p.sellingPrice - cost(p), pc: pct(p.sellingPrice, cost(p))! }))
      .sort((a, b) => (sort === 'low' ? a.pc - b.pc : b.pc - a.pc))
      .slice(0, 30);
  }, [products, showCost, sort]);

  return (
    <>
      <PageHeader title="🔎 اعرف السعر" sub={showCost ? 'امسح الباركود أو اكتب الاسم — السعر والمكسب والكمية' : 'امسح الباركود أو اكتب الاسم — السعر والكمية'} />
      <div className="grid lg:grid-cols-5 gap-4">
        <div className="lg:col-span-3 space-y-3">
          <Card>
            <div className="p-3 relative">
              <Input ref={box} autoFocus value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={onKey} placeholder="امسح الباركود أو اكتب اسم المنتج" className="!h-14 !text-xl" data-price-search />
              {hits.length > 0 && (
                <div className="absolute z-10 inset-x-3 bg-white border border-gray-200 rounded-lg shadow-lg mt-1">
                  {hits.map((p) => (
                    <button key={p.id} onClick={() => pick(p)} className="w-full text-start px-3 py-2.5 hover:bg-brand-50 flex justify-between cursor-pointer">
                      <span className="font-semibold">{p.name}</span>
                      <span className="num font-bold">{money(p.sellingPrice)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Card>
          {loading && !products ? (
            <Spinner />
          ) : !sel ? (
            <Card>
              <Empty>امسح أي منتج عشان تعرف سعره</Empty>
            </Card>
          ) : (
            <PriceCard p={sel} showCost={showCost} />
          )}
        </div>
        {showCost && (
          <Card
            className="lg:col-span-2 self-start"
            title={
              <div className="flex items-center gap-2">
                <span>المكسب في كل منتج</span>
                <div className="ms-auto flex gap-1 text-xs">
                  <button onClick={() => setSort('low')} className={cx('px-2 py-1 rounded-full cursor-pointer', sort === 'low' ? 'bg-red-100 text-red-800 font-bold' : 'text-gray-500')}>الأقل مكسب</button>
                  <button onClick={() => setSort('high')} className={cx('px-2 py-1 rounded-full cursor-pointer', sort === 'high' ? 'bg-emerald-100 text-emerald-800 font-bold' : 'text-gray-500')}>الأعلى مكسب</button>
                </div>
              </div>
            }
          >
            {!ranked.length ? (
              <Empty>مفيش منتجات ليها تكلفة لسه</Empty>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>المنتج</th>
                    <th>التكلفة</th>
                    <th>البيع</th>
                    <th>مكسب القطعة</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.map(({ p, profit, pc }) => (
                    <tr key={p.id} className="cursor-pointer" onClick={() => setSel(p)}>
                      <td className="font-semibold">{p.name}</td>
                      <td className="num">{money(cost(p))}</td>
                      <td className="num">{money(p.sellingPrice)}</td>
                      <td className={cx('num font-bold', profit <= 0 ? 'text-red-600' : pc < 10 ? 'text-orange-600' : 'text-emerald-700')}>
                        {money(profit)} <span className="text-xs">({pc}%)</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}
      </div>
    </>
  );
}

function PriceCard({ p, showCost }: { p: any; showCost: boolean }) {
  const c = p.avgCost > 0 ? p.avgCost : p.purchasePrice ?? 0;
  const profit = p.sellingPrice - c;
  const wsProfit = p.wholesalePrice ? p.wholesalePrice - c : null;
  return (
    <div className="rounded-2xl border-2 border-brand-200 bg-white shadow-sm p-5 space-y-4" data-price-card>
      <div className="text-2xl font-extrabold">{p.name}</div>
      <div className="flex flex-wrap gap-4 items-end">
        <div>
          <div className="text-sm text-gray-500">سعر القطعة</div>
          <div className="text-5xl font-extrabold text-brand-800 num" data-price>{money(p.sellingPrice)}</div>
        </div>
        {p.wholesalePrice > 0 && (
          <div className="rounded-xl bg-violet-50 px-3 py-2">
            <div className="text-xs text-violet-700">🏷 سعر الجملة</div>
            <div className="text-2xl font-extrabold text-violet-900 num">{money(p.wholesalePrice)}</div>
          </div>
        )}
      </div>
      {(p.packages ?? []).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {p.packages.map((k: any) => (
            <div key={k.id} className="rounded-xl bg-gray-50 border border-gray-100 px-3 py-2">
              <div className="text-xs text-gray-500">{k.name} ({qty(k.pieces)} قطعة)</div>
              <div className="text-lg font-bold num">{money(k.price)}</div>
              {showCost && c > 0 && <div className="text-[11px] text-emerald-700">مكسب {money(k.price - c * k.pieces)}</div>}
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <LocBadge loc="SHOP" status={p.shopQty <= 0 ? 'out' : p.minStock > 0 && p.shopQty <= p.minStock ? 'low' : undefined}>🏪 المحل: {qty(p.shopQty)} قطعة</LocBadge>
        <LocBadge loc="WAREHOUSE">🏬 المخزن: {packsText(p.warehouse, p.packages) || 'فاضي'}</LocBadge>
      </div>
      {showCost && (
        <div className={cx('rounded-xl p-3 grid grid-cols-3 gap-2 text-center', profit > 0 ? 'bg-emerald-50' : 'bg-red-50')} data-profit>
          <div>
            <div className="text-xs text-gray-500">التكلفة</div>
            <div className="text-xl font-bold num">{c > 0 ? money(c) : '—'}</div>
          </div>
          <div>
            <div className="text-xs text-gray-500">مكسب القطعة</div>
            <div className={cx('text-xl font-extrabold num', profit > 0 ? 'text-emerald-800' : 'text-red-600')}>{c > 0 ? money(profit) : '—'}</div>
          </div>
          <div>
            <div className="text-xs text-gray-500">النسبة</div>
            <div className={cx('text-xl font-extrabold num', profit > 0 ? 'text-emerald-800' : 'text-red-600')}>{pct(p.sellingPrice, c) != null ? `${pct(p.sellingPrice, c)}%` : '—'}</div>
          </div>
          {wsProfit != null && c > 0 && <div className="col-span-3 text-sm text-violet-800">بسعر الجملة: مكسب القطعة {money(wsProfit)} ({pct(p.wholesalePrice, c)}%)</div>}
        </div>
      )}
    </div>
  );
}
