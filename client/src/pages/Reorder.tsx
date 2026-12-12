// «🛒 الطلبية»: الأصناف اللي محتاجة تتطلب، متجمعة حسب المورد، بالكمية المقترحة بالكرتونة (تكفي أسبوعين).
// تعدّل الكميات ← «📲 ابعت للمندوب» على واتساب، أو «📝 مسودة فاتورة شراء» تستلمها لما البضاعة توصل.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { post } from '../api';
import { useAuth } from '../auth';
import { cx, money, qty, Spinner, useFetch, useToast } from '../ui';
import { openWhatsApp } from '../whatsapp';

type Line = { productId: number; name: string; reason: string; shopQty: number; warehouseQty: number; perWeek: number; packSize: number; packName: string; packs: number; unitCost: number };
type Group = { supplierId: number | null; supplierName: string; phone: string | null; lines: Line[] };

const REASON_TONE: Record<string, string> = { خلص: 'bg-red-100 text-red-700', 'المحل ناقص والمخزن فاضي': 'bg-orange-100 text-orange-800', 'المخزن وصل للحد الأدنى': 'bg-blue-100 text-blue-800' };

export default function Reorder({ mobile }: { mobile?: boolean }) {
  const { data, loading, reload } = useFetch<Group[]>('/reorder');
  const { settings } = useAuth();
  const toast = useToast();
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => setQtyMap({}), [data]);
  const k = (g: Group, l: Line) => `${g.supplierId ?? 0}:${l.productId}`;
  const packsOf = (g: Group, l: Line) => qtyMap[k(g, l)] ?? l.packs;
  const chosen = (g: Group) => g.lines.filter((l) => !off[k(g, l)] && packsOf(g, l) > 0);

  const send = (g: Group) => {
    const ls = chosen(g);
    if (!ls.length) return toast.info('اختار صنف واحد على الأقل');
    const text = [`السلام عليكم 🌷`, `طلبية ${settings.shop_name || 'المحل'}:`, ...ls.map((l) => `• ${packsOf(g, l)} ${l.packName}${l.packSize > 1 ? ` (${l.packSize})` : ''} — ${l.name}`), '', 'وشكرًا'].join('\n');
    openWhatsApp(g.phone, text);
  };
  const draft = async (g: Group) => {
    if (!g.supplierId) return toast.info('الأصناف دي ملهاش مورد معروف — سجّلها من فاتورة شراء عادية');
    const ls = chosen(g);
    if (!ls.length) return toast.info('اختار صنف واحد على الأقل');
    setBusy(g.supplierId);
    try {
      const r = await post<{ id: number }>('/purchases', {
        supplierId: g.supplierId,
        discount: 0,
        plannedPaid: 0,
        receive: false,
        notes: 'من شاشة الطلبية',
        items: ls.map((l) =>
          l.packSize > 1
            ? { productId: l.productId, quantity: packsOf(g, l), unitCost: l.unitCost || 0, packSize: l.packSize, packName: l.packName, toWarehousePacks: packsOf(g, l), warehousePackSize: l.packSize }
            : { productId: l.productId, quantity: packsOf(g, l), unitCost: l.unitCost || 0, toWarehousePacks: 0 },
        ),
      });
      toast.ok('اتعملت مسودة فاتورة شراء — استلمها لما البضاعة توصل');
      if (!mobile) window.location.assign(`/purchases/${r.id}/edit`);
      else reload();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(null);
    }
  };

  if (loading && !data) return <Spinner />;
  const groups = data ?? [];
  return (
    <div className="space-y-4">
      <div className={cx('rounded-2xl p-4 text-white bg-gradient-to-l from-emerald-600 to-teal-700 shadow', mobile && 'rounded-2xl')}>
        <div className="text-xl font-extrabold">🛒 الطلبية</div>
        <div className="text-sm opacity-90">الأصناف اللي خلصت أو قربت تخلص، متجمعة حسب المورد. الكمية المقترحة تكفي أسبوعين حسب البيع — عدّلها براحتك.</div>
      </div>
      {!groups.length && <div className="rounded-2xl bg-white border border-gray-100 p-8 text-center text-gray-500">👌 مفيش حاجة محتاجة تتطلب دلوقتي</div>}
      {groups.map((g) => {
        const ls = chosen(g);
        const est = ls.reduce((a, l) => a + packsOf(g, l) * (l.unitCost || 0), 0);
        return (
          <div key={g.supplierId ?? 0} className="rounded-2xl bg-white border-2 border-emerald-100 shadow-sm overflow-hidden" data-reorder-group={g.supplierId ?? 0}>
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 bg-emerald-50">
              <div className="flex-1 min-w-0">
                <div className="font-extrabold text-emerald-900 truncate">🏭 {g.supplierName}</div>
                <div className="text-xs text-gray-600">{g.lines.length} صنف{g.phone ? ` · 📞 ${g.phone}` : ' · مفيش رقم للمندوب'}</div>
              </div>
              {est > 0 && <div className="text-sm">تقريبًا <b className="num">{money(est)}</b></div>}
            </div>
            <div className="divide-y divide-gray-100">
              {g.lines.map((l) => {
                const on = !off[k(g, l)];
                const n = packsOf(g, l);
                return (
                  <div key={l.productId} className={cx('flex flex-wrap items-center gap-2 px-4 py-2.5', !on && 'opacity-40')}>
                    <input type="checkbox" className="w-5 h-5 accent-emerald-600" checked={on} onChange={(e) => setOff({ ...off, [k(g, l)]: !e.target.checked })} aria-label="ضمن الطلبية" />
                    <div className="flex-1 min-w-40">
                      <div className="font-bold">{l.name}</div>
                      <div className="text-[11px] text-gray-500 flex flex-wrap gap-x-2">
                        <span className={cx('rounded-full px-2 font-bold', REASON_TONE[l.reason] ?? 'bg-amber-100 text-amber-800')}>{l.reason}</span>
                        <span>🏪 {qty(l.shopQty)}</span>
                        <span>🏬 {qty(l.warehouseQty)}</span>
                        {l.perWeek > 0 && <span>بيتباع {qty(l.perWeek)} في الأسبوع</span>}
                      </div>
                    </div>
                    <div className="inline-flex items-center rounded-xl border border-emerald-200 bg-emerald-50 font-bold text-emerald-900">
                      <button className="w-9 h-9 cursor-pointer" onClick={() => setQtyMap({ ...qtyMap, [k(g, l)]: Math.max(0, n - 1) })} aria-label="أقل">−</button>
                      <span className="min-w-10 text-center num">{n}</span>
                      <button className="w-9 h-9 cursor-pointer" onClick={() => setQtyMap({ ...qtyMap, [k(g, l)]: n + 1 })} aria-label="أكتر">+</button>
                    </div>
                    <span className="text-sm w-24">{l.packName}{l.packSize > 1 ? ` (${l.packSize})` : ''}</span>
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-2 p-3 bg-gray-50">
              <button onClick={() => send(g)} className="flex-1 min-w-40 h-11 rounded-xl bg-green-600 hover:bg-green-700 text-white font-bold cursor-pointer" data-reorder-wa>
                📲 ابعت للمندوب على واتساب
              </button>
              {g.supplierId && (
                <button onClick={() => draft(g)} disabled={busy === g.supplierId} className="flex-1 min-w-40 h-11 rounded-xl border-2 border-emerald-600 text-emerald-800 font-bold cursor-pointer disabled:opacity-50" data-reorder-draft>
                  📝 مسودة فاتورة شراء
                </button>
              )}
            </div>
          </div>
        );
      })}
      {!mobile && <p className="text-xs text-gray-500">المسودة ما بتغيرش المخزون ولا الحساب — بتلاقيها في <Link to="/purchases" className="text-sky-700 font-bold">المشتريات</Link> وتأكدها لما البضاعة توصل.</p>}
    </div>
  );
}
