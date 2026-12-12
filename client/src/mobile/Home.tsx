import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { qty } from '../ui';
import { ago, Amount, Kpi, MCard, MError, presetRange, Skeleton, useOverview } from './kit';
import { useMemo } from 'react';

export default function Home() {
  const { user, can } = useAuth();
  const range = useMemo(() => presetRange('today'), []);
  const { data: d, error, reload } = useOverview(range);
  if (!d && error) return <MError msg={error} onRetry={reload} />;
  if (!d) return <Skeleton rows={6} />;

  const hello = (
    <div className="mb-3">
      <div className="text-lg font-extrabold text-gray-900">أهلًا {user!.name.split(' ')[0]} 👋</div>
      <div className="text-xs text-gray-500">{new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</div>
      {can('purchases.manage', 'purchases.receive') && (
        <Link to="/m/purchase/new" className="mt-3 flex items-center justify-between rounded-2xl bg-brand-700 text-white shadow-sm px-4 h-14 font-bold active:opacity-90">
          <span>{can('purchases.manage') ? '🚚 تسجيل فاتورة مندوب' : '📥 استلام بضاعة من المندوب'}</span>
          <span className="text-sm">+</span>
        </Link>
      )}
      {can('purchases.manage') && (
        <Link to="/m/reorder" className="mt-3 flex items-center justify-center rounded-2xl bg-gradient-to-l from-emerald-600 to-teal-700 text-white shadow-sm h-14 font-bold active:opacity-90" data-home-reorder>
          📝 الطلبية
        </Link>
      )}
      {can('inventory.count', 'inventory.adjust') && (
        <Link to="/m/count" className="mt-3 flex items-center justify-between rounded-2xl bg-white border border-gray-100 shadow-sm px-4 h-14 font-bold active:bg-gray-50">
          <span>📋 الجرد بالموبايل</span>
          <span className="text-brand-700 text-sm">فتح ←</span>
        </Link>
      )}
    </div>
  );

  if (d.limited) {
    return (
      <div className="space-y-3">
        {hello}
        <div className="grid grid-cols-2 gap-3">
          <Kpi big tone="green" icon="💵" label="مبيعاتك اليوم" value={<Amount v={d.today.salesTotal} plain />} sub={`${d.today.salesCount} فاتورة`} />
          <Kpi icon="🗓" label="مبيعاتك هذا الشهر" value={<Amount v={d.month.salesTotal} />} sub={`${d.month.salesCount} فاتورة`} />
          <Kpi icon="↩" label="مرتجعاتك اليوم" value={d.today.returnsCount} tone={d.today.returnsCount ? 'amber' : 'white'} />
        </div>
        <LowStockCard low={d.lowStock} />
      </div>
    );
  }

  const t = d.today;
  const m = d.month;
  return (
    <div className="space-y-3">
      {hello}
      {d.pendingApprovals > 0 && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-amber-900 text-sm font-bold">✋ {d.pendingApprovals} طلب إلغاء فاتورة بانتظار موافقتك (من برنامج المحل)</div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Kpi big tone="green" icon="💵" label="مبيعات اليوم" value={<Amount v={t.salesTotal} plain />} sub={`${t.salesCount} فاتورة · صافي بعد المرتجعات ${qty(t.netSales)} ج.م`} />
        {d.showProfit && <Kpi icon="📈" label="ربح اليوم (مجمل)" value={<Amount v={t.grossProfit} />} sub={`هامش ${t.grossMargin}%`} />}
        <Kpi icon="💸" label="مصروفات اليوم" value={<Amount v={t.expenses} />} tone={t.expenses ? 'amber' : 'white'} />
        {d.showProfit && <Kpi icon="✅" label="صافي ربح اليوم" value={<Amount v={t.netProfit} />} tone={t.netProfit < 0 ? 'red' : 'white'} sub="الربح − المصروفات" />}
        <Kpi icon="↩" label="مرتجعات اليوم" value={<Amount v={t.returnsRefund} />} sub={`${t.returnsCount} صنف`} tone={t.returnsCount ? 'amber' : 'white'} />
      </div>

      {d.cash && (
        <MCard title="💰 الخزنة الآن">
          <div className="px-4 pb-1 text-3xl font-extrabold text-brand-800">
            <Amount v={d.cash.total} />
          </div>
          <div className="divide-y divide-gray-100">
            {d.cash.boxes.map((b: any) => (
              <div key={b.id} className="flex justify-between px-4 py-2.5 text-sm">
                <span className="text-gray-600">{b.name}</span>
                <b>
                  <Amount v={b.balance} />
                </b>
              </div>
            ))}
          </div>
        </MCard>
      )}

      <MCard title="🗓 هذا الشهر حتى الآن" action={<Link to="/m/reports" className="text-sm font-bold text-brand-700 py-2">التفاصيل ←</Link>}>
        <div className="grid grid-cols-2 gap-px bg-gray-100 border-t border-gray-100 rounded-b-2xl overflow-hidden">
          <Cell label="المبيعات" v={m.salesTotal} sub={`${m.salesCount} فاتورة`} />
          <Cell label="المصروفات" v={m.expenses} />
          {d.showProfit && <Cell label="مجمل الربح" v={m.grossProfit} />}
          {d.showProfit && <Cell label="صافي الربح" v={m.netProfit} strong />}
        </div>
      </MCard>

      <MCard title="🔥 الأكثر مبيعًا اليوم">
        {d.topProducts.length === 0 ? (
          <div className="px-4 pb-4 text-sm text-gray-500">لا مبيعات بعد اليوم</div>
        ) : (
          <TopList rows={d.topProducts.slice(0, 5)} showProfit={d.showProfit} />
        )}
      </MCard>

      <LowStockCard low={d.lowStock} />

      {d.employees.length > 0 && (
        <MCard title="👥 نشاط اليوم" action={d.employees && <Link to="/m/activity" className="text-sm font-bold text-brand-700 py-2">السجل ←</Link>}>
          <div className="divide-y divide-gray-100">
            {d.employees.map((e: any) => (
              <div key={e.userId} className="px-4 py-2.5 flex items-center justify-between text-sm">
                <div>
                  <div className="font-bold">{e.name}</div>
                  <div className="text-[11px] text-gray-500">آخر نشاط {ago(e.lastActivityAt)}{e.cancelledCount ? ` · ${e.cancelledCount} إلغاء` : ''}{e.returnsCount ? ` · ${e.returnsCount} مرتجع` : ''}</div>
                </div>
                <div className="text-end">
                  <b>
                    <Amount v={e.salesTotal} />
                  </b>
                  <div className="text-[11px] text-gray-500">{e.salesCount} فاتورة</div>
                </div>
              </div>
            ))}
          </div>
        </MCard>
      )}
    </div>
  );
}

function Cell({ label, v, sub, strong }: { label: string; v: number; sub?: string; strong?: boolean }) {
  return (
    <div className="bg-white px-4 py-3">
      <div className="text-xs text-gray-500">{label}</div>
      <div className={strong ? 'text-lg font-extrabold text-brand-800' : 'text-base font-bold'}>
        <Amount v={v} />
      </div>
      {sub && <div className="text-[11px] text-gray-400">{sub}</div>}
    </div>
  );
}

export function TopList({ rows, showProfit }: { rows: any[]; showProfit: boolean }) {
  const max = Math.max(...rows.map((r) => r.qty), 1);
  return (
    <div className="px-4 pb-3 space-y-2.5">
      {rows.map((r, i) => (
        <div key={r.productId}>
          <div className="flex justify-between text-sm gap-2">
            <span className="font-semibold truncate">
              <span className="text-gray-400 num me-1">{i + 1}.</span>
              {r.name}
            </span>
            <span className="shrink-0 text-gray-600 num">
              {qty(r.qty)} قطعة · <Amount v={r.revenue} />
            </span>
          </div>
          <div className="h-2 rounded-full bg-gray-100 mt-1 overflow-hidden">
            <div className="h-full rounded-full" style={{ width: `${(r.qty / max) * 100}%`, background: r.color ?? '#059669' }} />
          </div>
          {showProfit && r.profit !== undefined && <div className="text-[11px] text-gray-500 mt-0.5">ربح <Amount v={r.profit} /></div>}
        </div>
      ))}
    </div>
  );
}

export function LowStockCard({ low }: { low: { count: number; rows: any[] } }) {
  return (
    <MCard title={`📉 النواقص (${low.count})`} action={low.count > 0 && <Link to="/m/stock" className="text-sm font-bold text-brand-700 py-2">الكل ←</Link>}>
      {low.count === 0 ? (
        <div className="px-4 pb-4 text-sm text-gray-500">✔ كل المنتجات فوق الحد الأدنى</div>
      ) : (
        <div className="divide-y divide-gray-100">
          {low.rows.slice(0, 5).map((p) => (
            <div key={p.id} className="px-4 py-2.5 flex justify-between items-center text-sm">
              <span className="font-semibold truncate">{p.name}</span>
              <span className={p.out ? 'text-red-600 font-extrabold num' : 'text-amber-700 font-bold num'}>
                {p.out ? 'نفد' : `${qty(p.stockQty)} / ${qty(p.minStock)}`}
              </span>
            </div>
          ))}
        </div>
      )}
    </MCard>
  );
}
