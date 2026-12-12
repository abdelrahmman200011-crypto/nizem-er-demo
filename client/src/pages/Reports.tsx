import { useMemo, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { qs } from '../api';
import { Badge, Card, DateRange, daysAgo, Empty, ExportButtons, fdate, fdt, Input, Money, money, PageHeader, qty, Select, Spinner, Stat, Tabs, today, useFetch } from '../ui';

type T = 'summary' | 'sales' | 'products' | 'top' | 'stagnant' | 'inventory' | 'movements' | 'customers' | 'suppliers' | 'expenses' | 'employees';

export default function Reports() {
  const [tab, setTab] = useState<T>('summary');
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const ranged = !['stagnant', 'inventory', 'customers', 'suppliers'].includes(tab);
  return (
    <>
      <PageHeader title="التقارير والأرباح" actions={ranged && <DateRange from={from} to={to} onChange={(f, t) => (setFrom(f), setTo(t))} />} />
      <Tabs
        tabs={[
          { key: 'summary', label: 'الملخص المالي' },
          { key: 'sales', label: 'المبيعات اليومية/الشهرية' },
          { key: 'products', label: 'الأرباح حسب المنتج' },
          { key: 'top', label: 'الأكثر مبيعًا' },
          { key: 'stagnant', label: 'الراكدة' },
          { key: 'inventory', label: 'قيمة المخزون' },
          { key: 'movements', label: 'حركة المخزون' },
          { key: 'customers', label: 'ديون العملاء' },
          { key: 'suppliers', label: 'مستحقات الموردين' },
          { key: 'expenses', label: 'المصروفات' },
          { key: 'employees', label: 'حركة العاملين' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="hidden print:block mb-3 text-sm">الفترة: {from} — {to}</div>
      {tab === 'summary' && <Summary from={from} to={to} />}
      {tab === 'sales' && <SalesReport from={from} to={to} />}
      {(tab === 'products' || tab === 'top') && <ProductsReport from={from} to={to} sortBy={tab === 'top' ? 'qty' : 'profit'} />}
      {tab === 'stagnant' && <Stagnant />}
      {tab === 'inventory' && <Inventory />}
      {tab === 'movements' && <Movements from={from} to={to} />}
      {tab === 'customers' && <Balances path="/reports/customer-debts" label="ديون العملاء" party="العميل" />}
      {tab === 'suppliers' && <Balances path="/reports/supplier-dues" label="مستحقات الموردين" party="المورد" />}
      {tab === 'expenses' && <ExpensesReport from={from} to={to} />}
      {tab === 'employees' && <Employees from={from} to={to} />}
    </>
  );
}

function Summary({ from, to }: { from: string; to: string }) {
  const { data: s } = useFetch<any>(`/reports/summary${qs({ from, to })}`);
  if (!s) return <Spinner />;
  const line = (label: string, v: number, opts: { bold?: boolean; minus?: boolean; note?: string } = {}) => (
    <tr className={opts.bold ? 'font-bold bg-gray-50' : ''}>
      <td>{label}{opts.note && <div className="text-xs text-gray-500 font-normal">{opts.note}</div>}</td>
      <td className="w-48"><Money v={opts.minus ? -v : v} /></td>
    </tr>
  );
  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="إجمالي المبيعات" value={<Money v={s.salesTotal} />} sub={`${s.salesCount} فاتورة`} />
          <Stat label="مجمل الربح" value={<Money v={s.grossProfit} />} tone="green" sub={`هامش ${s.grossMargin}%`} />
          <Stat label="المصروفات" value={<Money v={s.expenses} />} tone="amber" />
          <Stat label="صافي الربح التشغيلي" value={<Money v={s.netProfit} />} tone={s.netProfit >= 0 ? 'green' : 'red'} />
        </div>
        <Card title="قائمة الدخل للفترة" actions={<ExportButtons filename={`pnl-${from}-${to}`} rows={[s]} columns={[{ key: 'salesTotal', label: 'إجمالي المبيعات' }, { key: 'tax', label: 'الضريبة' }, { key: 'returnsRefund', label: 'المرتجعات' }, { key: 'netSales', label: 'صافي المبيعات' }, { key: 'cogs', label: 'تكلفة المبيعات' }, { key: 'grossProfit', label: 'مجمل الربح' }, { key: 'expenses', label: 'المصروفات' }, { key: 'netProfit', label: 'صافي الربح' }]} />}>
          <table className="tbl">
            <tbody>
              {line('إجمالي المبيعات (شامل الضريبة)', s.salesTotal, { note: `يشمل آجل بقيمة ${money(s.creditSales)} · خصومات ممنوحة ${money(s.discounts)}` })}
              {s.tax > 0 && line('ضريبة المبيعات (ليست إيرادًا)', s.tax, { minus: true })}
              {s.returnsRefund > 0 && line('مرتجعات المبيعات', s.returnsRefund, { minus: true })}
              {line('صافي المبيعات', s.netSales, { bold: true })}
              {line('تكلفة البضاعة المباعة', s.cogs, { minus: true, note: 'بتكلفة كل صنف وقت بيعه (متوسط مرجح)' })}
              {line('مجمل الربح', s.grossProfit, { bold: true })}
              {line('المصروفات التشغيلية', s.expenses, { minus: true })}
              {line('صافي الربح التشغيلي', s.netProfit, { bold: true })}
            </tbody>
          </table>
        </Card>
      </div>
      <Card title="حركة النقدية (ليست ربحًا)">
        <table className="tbl">
          <tbody>
            <tr><td>إجمالي ما دخل الخزائن</td><td><Money v={s.cashIn} className="text-brand-700" /></td></tr>
            <tr><td>إجمالي ما خرج</td><td><Money v={-s.cashOut} /></td></tr>
            <tr className="font-bold"><td>صافي النقدية</td><td><Money v={s.netCash} /></td></tr>
            <tr><td>منها سحوبات شخصية</td><td><Money v={s.withdrawals} /></td></tr>
          </tbody>
        </table>
        <p className="text-xs text-gray-500 p-3 leading-6">تحصيل الديون القديمة يزيد النقدية ولا يُحسب ربحًا جديدًا، وسداد الموردين يقلل النقدية ولا يُحسب مصروفًا جديدًا.</p>
      </Card>
    </div>
  );
}

function SalesReport({ from, to }: { from: string; to: string }) {
  const [group, setGroup] = useState<'day' | 'month'>('day');
  const { data } = useFetch<any>(`/reports/sales${qs({ from, to, group })}`);
  const cols = [{ key: 'period', label: 'الفترة' }, { key: 'count', label: 'الفواتير' }, { key: 'salesTotal', label: 'إجمالي المبيعات' }, { key: 'netSales', label: 'صافي المبيعات' }, { key: 'cogs', label: 'التكلفة' }, { key: 'grossProfit', label: 'مجمل الربح' }, { key: 'expenses', label: 'المصروفات' }, { key: 'netProfit', label: 'صافي الربح' }];
  return (
    <Card actions={<><Select value={group} onChange={(e) => setGroup(e.target.value as any)} className="!w-32"><option value="day">يومي</option><option value="month">شهري</option></Select>{data && <ExportButtons filename={`sales-${group}`} rows={data.rows} columns={cols} />}</>} title="المبيعات والأرباح">
      {!data ? <Spinner /> : (
        <>
          <div className="h-72 p-3" dir="ltr">
            <ResponsiveContainer>
              <ComposedChart data={data.rows}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef0ef" />
                <XAxis dataKey="period" tick={{ fontSize: 11 }} reversed />
                <YAxis orientation="right" tick={{ fontSize: 11 }} width={60} />
                <Tooltip formatter={(v: number) => money(v)} contentStyle={{ fontFamily: 'Cairo', direction: 'rtl' }} />
                <Legend wrapperStyle={{ fontFamily: 'Cairo' }} />
                <Bar dataKey="netSales" name="صافي المبيعات" fill="#166534" radius={[3, 3, 0, 0]} />
                <Line dataKey="grossProfit" name="مجمل الربح" stroke="#16a34a" strokeWidth={2} dot={false} />
                <Line dataKey="netProfit" name="صافي الربح" stroke="#d97706" strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <table className="tbl">
            <thead><tr>{cols.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
            <tbody>
              {[...data.rows].reverse().filter((r: any) => r.count || r.expenses).map((r: any) => (
                <tr key={r.period}><td className="num">{r.period}</td><td className="num">{r.count}</td><td><Money v={r.salesTotal} cur={false} /></td><td><Money v={r.netSales} cur={false} /></td><td><Money v={r.cogs} cur={false} /></td><td><Money v={r.grossProfit} cur={false} /></td><td><Money v={r.expenses} cur={false} /></td><td><Money v={r.netProfit} cur={false} className="font-bold" /></td></tr>
              ))}
            </tbody>
            <tfoot><tr><td>الإجمالي</td><td className="num">{data.totals.salesCount}</td><td><Money v={data.totals.salesTotal} cur={false} /></td><td><Money v={data.totals.netSales} cur={false} /></td><td><Money v={data.totals.cogs} cur={false} /></td><td><Money v={data.totals.grossProfit} cur={false} /></td><td><Money v={data.totals.expenses} cur={false} /></td><td><Money v={data.totals.netProfit} cur={false} /></td></tr></tfoot>
          </table>
        </>
      )}
    </Card>
  );
}

function ProductsReport({ from, to, sortBy }: { from: string; to: string; sortBy: 'qty' | 'profit' }) {
  const { data } = useFetch<any>(`/reports/products${qs({ from, to })}`);
  const rows = useMemo(() => [...(data?.rows ?? [])].sort((a, b) => b[sortBy] - a[sortBy]), [data, sortBy]);
  const cols = [{ key: 'name', label: 'المنتج' }, { key: 'category', label: 'التصنيف' }, { key: 'qty', label: 'الكمية المباعة' }, { key: 'returnedQty', label: 'المرتجع' }, { key: 'revenue', label: 'صافي المبيعات' }, { key: 'cost', label: 'التكلفة' }, { key: 'profit', label: 'الربح' }, { key: 'margin', label: 'الهامش %' }];
  return (
    <Card title={sortBy === 'qty' ? 'الأكثر مبيعًا (بالكمية)' : 'الأرباح حسب المنتج'} actions={<ExportButtons filename={sortBy === 'qty' ? 'top-products' : 'product-profit'} rows={rows} columns={cols} />}>
      {!data ? <Spinner /> : !rows.length ? <Empty>لا توجد مبيعات في الفترة</Empty> : (
        <table className="tbl">
          <thead><tr><th>#</th>{cols.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
          <tbody>
            {rows.map((r: any, i: number) => (
              <tr key={r.productId}><td className="text-gray-400">{i + 1}</td><td className="font-semibold">{r.name}</td><td>{r.category ?? '—'}</td><td className="num font-bold">{qty(r.qty)}</td><td className="num">{r.returnedQty ? qty(r.returnedQty) : '—'}</td><td><Money v={r.revenue} cur={false} /></td><td><Money v={r.cost} cur={false} /></td><td><Money v={r.profit} cur={false} className="font-bold" /></td><td><Badge tone={r.margin >= 20 ? 'green' : r.margin >= 10 ? 'amber' : 'red'}>{r.margin}%</Badge></td></tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={5}>الإجمالي</td><td><Money v={rows.reduce((a: number, r: any) => a + r.revenue, 0)} cur={false} /></td><td><Money v={rows.reduce((a: number, r: any) => a + r.cost, 0)} cur={false} /></td><td><Money v={rows.reduce((a: number, r: any) => a + r.profit, 0)} cur={false} /></td><td /></tr></tfoot>
        </table>
      )}
    </Card>
  );
}

function Stagnant() {
  const [days, setDays] = useState(30);
  const { data } = useFetch<any>(`/reports/stagnant?days=${days}`);
  const cols = [{ key: 'name', label: 'المنتج' }, { key: 'category', label: 'التصنيف' }, { key: 'stockQty', label: 'الرصيد' }, { key: 'stockValue', label: 'القيمة بالتكلفة' }, { key: 'lastSaleAt', label: 'آخر بيع' }];
  return (
    <Card title="منتجات راكدة (لم تُبع في الفترة ولديها رصيد)" actions={<><span className="text-sm">لم تُبع منذ</span><Input type="number" min="1" value={days} onChange={(e) => setDays(Number(e.target.value) || 30)} className="!w-20" /><span className="text-sm">يوم</span>{data && <ExportButtons filename="stagnant" rows={data.rows.map((r: any) => ({ ...r, lastSaleAt: fdate(r.lastSaleAt) }))} columns={cols} />}</>}>
      {!data ? <Spinner /> : !data.rows.length ? <Empty>لا توجد منتجات راكدة 👍</Empty> : (
        <table className="tbl">
          <thead><tr>{cols.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
          <tbody>{data.rows.map((r: any) => <tr key={r.productId}><td className="font-semibold">{r.name}</td><td>{r.category ?? '—'}</td><td className="num">{qty(r.stockQty)}</td><td><Money v={r.stockValue} /></td><td>{r.lastSaleAt ? fdate(r.lastSaleAt) : <Badge tone="red">لم يُبع أبدًا</Badge>}</td></tr>)}</tbody>
          <tfoot><tr><td colSpan={3}>رأس مال مجمّد</td><td><Money v={data.totalValue} /></td><td /></tr></tfoot>
        </table>
      )}
    </Card>
  );
}

function Inventory() {
  const { data } = useFetch<any>('/reports/inventory');
  const cols = [{ key: 'name', label: 'المنتج' }, { key: 'category', label: 'التصنيف' }, { key: 'stockQty', label: 'الرصيد' }, { key: 'avgCost', label: 'متوسط التكلفة' }, { key: 'costValue', label: 'القيمة بالتكلفة' }, { key: 'sellingPrice', label: 'سعر البيع' }, { key: 'retailValue', label: 'القيمة بسعر البيع' }];
  return (
    <Card title="قيمة المخزون = Σ (الكمية × متوسط تكلفة الوحدة)" actions={data && <ExportButtons filename="inventory-value" rows={data.rows} columns={cols} />}>
      {!data ? <Spinner /> : (
        <table className="tbl">
          <thead><tr>{cols.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
          <tbody>{data.rows.map((r: any) => <tr key={r.productId}><td>{r.name} {r.low && <Badge tone="amber">ناقص</Badge>}</td><td>{r.category ?? '—'}</td><td className="num">{qty(r.stockQty)}</td><td><Money v={r.avgCost} cur={false} /></td><td><Money v={r.costValue} cur={false} /></td><td><Money v={r.sellingPrice} cur={false} /></td><td><Money v={r.retailValue} cur={false} /></td></tr>)}</tbody>
          <tfoot><tr><td colSpan={4}>الإجمالي</td><td><Money v={data.totalCost} /></td><td /><td><Money v={data.totalRetail} /></td></tr></tfoot>
        </table>
      )}
    </Card>
  );
}

function Movements({ from, to }: { from: string; to: string }) {
  const [type, setType] = useState('');
  const { data } = useFetch<any[]>(`/reports/stock-movements${qs({ from, to, type })}`);
  const cols = [{ key: 'createdAt', label: 'التاريخ' }, { key: 'productName', label: 'المنتج' }, { key: 'typeName', label: 'النوع' }, { key: 'quantity', label: 'الكمية' }, { key: 'unitCost', label: 'التكلفة' }, { key: 'balanceAfter', label: 'الرصيد بعدها' }, { key: 'note', label: 'المرجع' }, { key: 'userName', label: 'المستخدم' }];
  return (
    <Card title="حركة المخزون" actions={<><Select value={type} onChange={(e) => setType(e.target.value)} className="!w-40"><option value="">كل الأنواع</option><option value="PURCHASE">مشتريات</option><option value="SALE">بيع</option><option value="SALE_RETURN">مرتجع مبيعات</option><option value="SALE_CANCEL">إلغاء بيع</option><option value="PURCHASE_RETURN">مرتجع مشتريات</option><option value="ADJUSTMENT">تسوية</option><option value="COUNT">جرد</option><option value="OPENING">افتتاحي</option></Select>{data && <ExportButtons filename="stock-movements" rows={data.map((r) => ({ ...r, createdAt: fdt(r.createdAt) }))} columns={cols} />}</>}>
      {!data ? <Spinner /> : !data.length ? <Empty /> : (
        <table className="tbl">
          <thead><tr>{cols.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
          <tbody>{data.map((m) => <tr key={m.id}><td className="text-gray-500">{fdt(m.createdAt)}</td><td>{m.productName}</td><td>{m.typeName}</td><td><span className={`num font-bold ${m.quantity > 0 ? 'text-brand-700' : 'text-red-600'}`}>{m.quantity > 0 ? '+' : ''}{qty(m.quantity)}</span></td><td><Money v={m.unitCost} cur={false} /></td><td className="num">{qty(m.balanceAfter)}</td><td className="text-xs">{m.note}</td><td>{m.userName}</td></tr>)}</tbody>
        </table>
      )}
    </Card>
  );
}

function Balances({ path, label, party }: { path: string; label: string; party: string }) {
  const { data } = useFetch<any>(path);
  const cols = [{ key: 'name', label: party }, { key: 'phone', label: 'الهاتف' }, { key: 'balance', label: 'الرصيد' }, { key: 'lastActivity', label: 'آخر حركة' }];
  return (
    <Card title={label} actions={data && <ExportButtons filename={path.split('/').pop()!} rows={data.rows.map((r: any) => ({ ...r, lastActivity: fdate(r.lastActivity) }))} columns={cols} />}>
      {!data ? <Spinner /> : !data.rows.length ? <Empty>لا توجد أرصدة مستحقة</Empty> : (
        <table className="tbl">
          <thead><tr><th>{party}</th><th>الهاتف</th><th>الرصيد</th><th>آخر حركة</th>{data.rows[0].lastPaymentAt !== undefined && <th>آخر دفعة</th>}</tr></thead>
          <tbody>{data.rows.map((r: any, i: number) => <tr key={i}><td className="font-semibold">{r.name}</td><td className="num">{r.phone}</td><td><Money v={r.balance} className="font-bold" /></td><td>{fdate(r.lastActivity)}</td>{r.lastPaymentAt !== undefined && <td>{fdate(r.lastPaymentAt)}</td>}</tr>)}</tbody>
          <tfoot><tr><td colSpan={2}>الإجمالي</td><td><Money v={data.total} /></td><td colSpan={2} /></tr></tfoot>
        </table>
      )}
    </Card>
  );
}

function ExpensesReport({ from, to }: { from: string; to: string }) {
  const { data } = useFetch<any>(`/reports/expenses${qs({ from, to })}`);
  return (
    <Card title={`المصروفات حسب النوع (${data?.count ?? 0} مصروف)`} actions={data && <ExportButtons filename="expenses-by-category" rows={data.byCategory} columns={[{ key: 'name', label: 'النوع' }, { key: 'total', label: 'الإجمالي' }]} />}>
      {!data ? <Spinner /> : !data.byCategory.length ? <Empty /> : (
        <table className="tbl">
          <thead><tr><th>النوع</th><th>الإجمالي</th><th>النسبة</th></tr></thead>
          <tbody>{data.byCategory.map((c: any) => <tr key={c.name}><td>{c.name}</td><td><Money v={c.total} /></td><td><div className="flex items-center gap-2"><div className="h-2 bg-brand-600 rounded" style={{ width: `${(c.total / data.total) * 160}px` }} /><span className="num text-xs">{((c.total / data.total) * 100).toFixed(1)}%</span></div></td></tr>)}</tbody>
          <tfoot><tr><td>الإجمالي</td><td><Money v={data.total} /></td><td /></tr></tfoot>
        </table>
      )}
    </Card>
  );
}

function Employees({ from, to }: { from: string; to: string }) {
  const { data } = useFetch<any>(`/reports/employees${qs({ from, to })}`);
  const cols = [{ key: 'name', label: 'المستخدم' }, { key: 'roleName', label: 'الدور' }, { key: 'salesCount', label: 'عدد الفواتير' }, { key: 'salesTotal', label: 'المبيعات' }, { key: 'discounts', label: 'الخصومات' }, { key: 'returnsCount', label: 'المرتجعات' }, { key: 'returnsTotal', label: 'قيمة المرتجعات' }, { key: 'cancelledCount', label: 'فواتير ملغاة' }, { key: 'expensesTotal', label: 'مصروفات سجلها' }, { key: 'actionsCount', label: 'إجمالي العمليات' }];
  return (
    <Card title="حركة العاملين" actions={data && <ExportButtons filename="employees" rows={data.rows} columns={cols} />}>
      {!data ? <Spinner /> : (
        <table className="tbl">
          <thead><tr>{cols.map((c) => <th key={c.key}>{c.label}</th>)}<th>آخر دخول</th></tr></thead>
          <tbody>{data.rows.map((r: any) => <tr key={r.userId}><td className="font-semibold">{r.name}</td><td>{r.roleName}</td><td className="num">{r.salesCount}</td><td><Money v={r.salesTotal} cur={false} /></td><td><Money v={r.discounts} cur={false} /></td><td className="num">{r.returnsCount}</td><td><Money v={r.returnsTotal} cur={false} /></td><td className="num">{r.cancelledCount}</td><td><Money v={r.expensesTotal} cur={false} /></td><td className="num">{r.actionsCount}</td><td>{fdt(r.lastLoginAt)}</td></tr>)}</tbody>
        </table>
      )}
    </Card>
  );
}
