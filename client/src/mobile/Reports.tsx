import { useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { qs } from '../api';
import { fdt, money, useFetch } from '../ui';
import { TopList } from './Home';
import { Amount, Kpi, MCard, MError, presetRange, Range, RangePicker, Skeleton, useOverview } from './kit';

const DAY = new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'numeric' });
const MONTH = new Intl.DateTimeFormat('ar-EG', { month: 'short' });

export default function Reports() {
  const [range, setRange] = useState<Range>(presetRange('7d'));
  const { data: d, error, reload, loading } = useOverview(range);
  const exp = useFetch<any>(`/reports/expenses${qs({ from: range.from, to: range.to })}`);

  return (
    <div className="space-y-3">
      <RangePicker value={range} onChange={setRange} />
      {!d && error ? (
        <MError msg={error} onRetry={reload} />
      ) : !d ? (
        <Skeleton rows={5} />
      ) : (
        <div className={loading ? 'opacity-60 transition' : 'transition'}>
          <Body d={d} exp={exp.data} />
        </div>
      )}
    </div>
  );
}

function Body({ d, exp }: { d: any; exp: any }) {
  const r = d.range;
  const chart = d.chart.map((c: any) => ({ ...c, label: d.chartGroup === 'month' ? MONTH.format(new Date(c.period + '-01T12:00:00')) : DAY.format(new Date(c.period + 'T12:00:00')) }));
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Kpi big tone="green" icon="💵" label="إجمالي المبيعات" value={<Amount v={r.salesTotal} plain />} sub={`${r.salesCount} فاتورة · متوسط الفاتورة ${money(r.avgTicket)}`} />
        <Kpi icon="🧾" label="صافي المبيعات" value={<Amount v={r.netSales} />} sub="بعد المرتجعات وقبل الضريبة" />
        {d.showProfit && <Kpi icon="📦" label="تكلفة البضاعة" value={<Amount v={r.cogs} />} sub="بتكلفة وقت البيع" />}
        {d.showProfit && <Kpi icon="📈" label="مجمل الربح" value={<Amount v={r.grossProfit} />} sub={`هامش ${r.grossMargin}%`} tone="blue" />}
        <Kpi icon="💸" label="المصروفات" value={<Amount v={r.expenses} />} tone={r.expenses ? 'amber' : 'white'} />
        {d.showProfit && <Kpi big icon="✅" label="صافي الربح الفعلي" value={<Amount v={r.netProfit} />} sub="صافي المبيعات − التكلفة − المصروفات" tone={r.netProfit < 0 ? 'red' : 'white'} />}
        <Kpi icon="↩" label="المرتجعات" value={<Amount v={r.returnsRefund} />} sub={`${d.returns.count} عملية`} tone={d.returns.count ? 'amber' : 'white'} />
        <Kpi icon="🏷" label="الخصومات" value={<Amount v={r.discounts} />} />
        <Kpi icon="📒" label="مبيعات آجلة" value={<Amount v={r.creditSales} />} />
        <Kpi icon="🏦" label="صافي حركة النقدية" value={<Amount v={r.netCash} />} sub={`داخل ${money(r.cashIn)} · خارج ${money(r.cashOut)}`} />
      </div>

      <MCard title={d.chartGroup === 'month' ? 'المبيعات حسب الشهر' : new Date(d.from).toDateString() === new Date(d.to).toDateString() ? 'آخر 7 أيام' : 'المبيعات يومًا بيوم'}>
        <div className="h-56 px-1 pb-2" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" reversed />
              <YAxis tick={{ fontSize: 10 }} width={44} orientation="right" />
              <Tooltip formatter={(v: any, n: any) => [money(v), n === 'netSales' ? 'صافي المبيعات' : n === 'netProfit' ? 'صافي الربح' : 'المصروفات']} labelStyle={{ direction: 'rtl' }} />
              <Bar dataKey="netSales" fill="#10B981" radius={[6, 6, 0, 0]} maxBarSize={28} />
              {d.showProfit && <Line dataKey="netProfit" stroke="#064E3B" strokeWidth={2.5} dot={false} type="monotone" />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="flex gap-4 justify-center text-[11px] text-gray-500 pb-3">
          <span><span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#10B981] me-1" />صافي المبيعات</span>
          {d.showProfit && <span><span className="inline-block w-3 h-0.5 bg-[#064E3B] me-1 align-middle" />صافي الربح</span>}
        </div>
      </MCard>

      <MCard title="🔥 الأكثر مبيعًا">
        {d.topProducts.length ? <TopList rows={d.topProducts} showProfit={d.showProfit} /> : <div className="px-4 pb-4 text-sm text-gray-500">لا مبيعات في هذه الفترة</div>}
      </MCard>

      {exp && exp.byCategory?.length > 0 && (
        <MCard title={`💸 المصروفات حسب البند (${exp.count})`}>
          <div className="divide-y divide-gray-100">
            {exp.byCategory.map((c: any) => (
              <div key={c.name} className="flex justify-between px-4 py-2.5 text-sm">
                <span>{c.name}</span>
                <b><Amount v={c.total} /></b>
              </div>
            ))}
          </div>
        </MCard>
      )}

      <MCard title={`↩ المرتجعات (${d.returns.count})`}>
        {d.returns.rows.length === 0 ? (
          <div className="px-4 pb-4 text-sm text-gray-500">لا مرتجعات في هذه الفترة</div>
        ) : (
          <div className="divide-y divide-gray-100">
            {d.returns.rows.map((x: any) => (
              <div key={x.id} className="px-4 py-2.5 text-sm">
                <div className="flex justify-between">
                  <b className="num">{x.returnNumber}</b>
                  <b className="text-red-700"><Amount v={x.totalRefund} /></b>
                </div>
                <div className="text-[11px] text-gray-500">
                  فاتورة <span className="num">{x.invoiceNumber}</span> · {x.userName} · {fdt(x.createdAt)} · {x.refundMethod === 'CASH' ? 'نقدًا' : 'خصم من حساب العميل'}
                </div>
                {x.reason && <div className="text-[11px] text-gray-600">السبب: {x.reason}</div>}
              </div>
            ))}
          </div>
        )}
      </MCard>

      <MCard title="👥 أداء المستخدمين">
        <div className="divide-y divide-gray-100">
          {d.employees.map((e: any) => (
            <div key={e.userId} className="px-4 py-2.5 text-sm">
              <div className="flex justify-between">
                <b>{e.name} <span className="text-[11px] text-gray-400 font-normal">{e.roleName}</span></b>
                <b><Amount v={e.salesTotal} /></b>
              </div>
              <div className="text-[11px] text-gray-500">
                {e.salesCount} فاتورة · خصومات {money(e.discounts)} · {e.cancelledCount} إلغاء · {e.returnsCount} مرتجع
              </div>
            </div>
          ))}
        </div>
      </MCard>
    </div>
  );
}
