import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../auth';
import { useLive, useLiveMode } from '../live';
import { Badge, Card, Empty, ErrorBox, Money, PageHeader, Spinner, Stat, money, qty, useFetch, Button } from '../ui';

const DAY = new Intl.DateTimeFormat('ar-EG', { weekday: 'short' });

export default function Dashboard() {
  const { can, user } = useAuth();
  const { data: d, loading, error, reload } = useFetch<any>('/dashboard');
  useLive(['sales', 'stock', 'cash', 'customers', 'purchases', 'notifications'], reload);
  const liveMode = useLiveMode();
  if (loading && !d) return <Spinner />;
  if (error) return <ErrorBox>{error}</ErrorBox>;
  if (!d) return null;

  if (d.limited) {
    return (
      <>
        <PageHeader title={`مرحبًا ${user!.name}`} sub="ملخص مبيعاتك اليوم" actions={can('sales.create') && <Link to="/pos"><Button size="lg">🛒 فتح الكاشير</Button></Link>} />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
          <Stat label="عدد فواتيرك اليوم" value={d.today.salesCount} icon="🧾" />
          <Stat label="إجمالي مبيعاتك اليوم" value={<Money v={d.today.salesTotal} />} tone="green" icon="💵" />
          <Stat label="منتجات تحت الحد الأدنى" value={d.lowStockCount} tone={d.lowStockCount ? 'red' : 'default'} icon="📉" />
        </div>
        <LowStock rows={d.lowStock} />
      </>
    );
  }

  const t = d.today;
  const chart = d.chart.map((r: any) => ({ ...r, label: DAY.format(new Date(r.period + 'T12:00:00')) }));
  return (
    <>
      <PageHeader title="لوحة التحكم" sub={liveMode === 'live' ? '● أرقام اليوم — تتحدث لحظيًا' : 'أرقام اليوم — تتحدث كل 30 ثانية'} actions={<Button variant="outline" size="sm" onClick={reload}>↻ تحديث</Button>} />
      {d.pendingApprovals > 0 && (
        <Link to="/sales?tab=approvals" className="block mb-4 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-amber-800 font-semibold">
          ✋ يوجد {d.pendingApprovals} طلب إلغاء فاتورة بانتظار موافقتك ←
        </Link>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
        <Stat label="مبيعات اليوم" value={<Money v={t.salesTotal} />} sub={`${t.salesCount} فاتورة · متوسط ${money(t.avgTicket)}`} icon="💵" />
        <Stat label="مجمل الربح" value={<Money v={t.grossProfit} />} tone="green" sub={`هامش ${t.grossMargin}% · صافي المبيعات ${money(t.netSales)}`} icon="📈" />
        <Stat label="المصروفات" value={<Money v={t.expenses} />} tone="amber" icon="💸" />
        <Stat label="صافي الربح" value={<Money v={t.netProfit} />} tone={t.netProfit >= 0 ? 'green' : 'red'} sub="مجمل الربح − المصروفات" icon="✅" />
        <Stat label="قيمة المخزون (بالتكلفة)" value={<Money v={d.inventoryValue} />} sub={`بسعر البيع: ${money(d.inventoryRetail)}`} icon="📦" />
        <Stat label="ديون العملاء" value={<Money v={d.customerDebts} />} tone="blue" sub="أرصدة مدينة لنا" icon="👥" />
        <Stat label="مستحقات الموردين" value={<Money v={d.supplierDues} />} tone="red" sub="أرصدة دائنة علينا" icon="🏭" />
        <Stat label="المنتجات الناقصة" value={d.lowStockCount} tone={d.lowStockCount ? 'red' : 'default'} sub="تحت الحد الأدنى" icon="📉" />
      </div>

      <div className="grid lg:grid-cols-3 gap-4 mb-5">
        <Card title="المبيعات والأرباح — آخر 7 أيام" className="lg:col-span-2">
          <div className="h-72 p-3" dir="ltr">
            <ResponsiveContainer>
              <BarChart data={chart} margin={{ top: 10, right: 10, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef0ef" />
                <XAxis dataKey="label" tick={{ fontFamily: 'Cairo', fontSize: 12 }} reversed />
                <YAxis orientation="right" tick={{ fontSize: 11 }} width={60} />
                <Tooltip formatter={(v: number) => money(v)} contentStyle={{ fontFamily: 'Cairo', direction: 'rtl' }} />
                <Legend wrapperStyle={{ fontFamily: 'Cairo' }} />
                <Bar dataKey="netSales" name="صافي المبيعات" fill="#166534" radius={[4, 4, 0, 0]} />
                <Bar dataKey="grossProfit" name="مجمل الربح" fill="#86efac" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="أرصدة الخزائن">
          <div className="p-4 space-y-3">
            {d.cashboxes.map((b: any) => (
              <div key={b.id} className="flex justify-between items-center">
                <span className="text-gray-600">{b.name}</span>
                <Money v={b.balance} className="font-bold text-lg" />
              </div>
            ))}
            <div className="border-t pt-3 text-xs text-gray-500 leading-6">
              نقدية اليوم: داخل <Money v={t.cashIn} /> · خارج <Money v={t.cashOut} />
              <br />
              صافي النقدية ليس هو الربح.
            </div>
          </div>
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <LowStock rows={d.lowStock} />
        <Card title="الأكثر مبيعًا — آخر 7 أيام">
          {d.topProducts.length === 0 ? (
            <Empty />
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>المنتج</th>
                  <th>الكمية</th>
                  <th>القيمة</th>
                </tr>
              </thead>
              <tbody>
                {d.topProducts.map((p: any) => (
                  <tr key={p.productId}>
                    <td>{p.name}</td>
                    <td className="num">{qty(p.qty)}</td>
                    <td>
                      <Money v={p.total} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}

function LowStock({ rows }: { rows: any[] }) {
  return (
    <Card title="منتجات تحتاج إعادة شراء" actions={<Link to="/products?filter=low" className="text-sm text-brand-700">عرض الكل</Link>}>
      {rows.length === 0 ? (
        <Empty>كل المنتجات فوق الحد الأدنى 👍</Empty>
      ) : (
        <table className="tbl">
          <thead>
            <tr>
              <th>المنتج</th>
              <th>الرصيد</th>
              <th>الحد الأدنى</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>
                  <Badge tone={p.stockQty <= 0 ? 'red' : 'amber'}>{qty(p.stockQty)}</Badge>
                </td>
                <td className="num">{qty(p.minStock)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
