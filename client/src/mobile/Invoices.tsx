// فواتير البيع على الموبايل: المالك يرى الكل (مع فلتر الكاشير والربح)، والعامل يرى فواتيره فقط (يطبّقه الخادم)
import { useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { qs } from '../api';
import { useAuth } from '../auth';
import { useLive } from '../live';
import { cx, fdt, money, qty, useFetch } from '../ui';
import { Amount, MCard, MError, presetRange, Range, RangePicker, Skeleton } from './kit';
import { openWhatsApp, saleText } from '../whatsapp';

const TIME = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
const ST: Record<string, [string, string]> = { COMPLETED: ['', ''], CANCELLED: ['ملغاة', 'bg-red-100 text-red-700'] };

export default function Invoices() {
  const { can } = useAuth();
  const all = can('reports.financial');
  const [range, setRange] = useState<Range>(presetRange('today'));
  const [userId, setUserId] = useState<number | ''>('');
  const [q, setQ] = useState('');
  const { data, error, reload, loading } = useFetch<any[]>(`/sales${qs({ from: range.from, to: range.to, userId: all ? userId : '' })}`);
  useLive(['sales'], reload);
  const known = useRef(new Map<number, string>());
  for (const s of data ?? []) if (s.userId) known.current.set(s.userId, s.userName);
  const rows = useMemo(() => (data ?? []).filter((s) => !q || s.invoiceNumber.includes(q) || (s.customerName ?? '').includes(q)), [data, q]);
  const done = rows.filter((s) => s.status === 'COMPLETED');
  const total = done.reduce((a, s) => a + s.total, 0);
  const profit = done.reduce((a, s) => a + (s.profit ?? 0), 0);
  const showProfit = done.some((s) => s.profit !== undefined);

  return (
    <div className="space-y-3">
      <h1 className="text-lg font-extrabold">🧾 فواتير البيع {!all && <span className="text-xs text-gray-500 font-normal">(فواتيرك)</span>}</h1>
      <RangePicker value={range} onChange={setRange} />
      {all && known.current.size > 1 && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
          <Chip on={userId === ''} onClick={() => setUserId('')}>
            كل الكاشيرات
          </Chip>
          {[...known.current.entries()].map(([id, name]) => (
            <Chip key={id} on={userId === id} onClick={() => setUserId(id)}>
              {name}
            </Chip>
          ))}
        </div>
      )}
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 رقم الفاتورة أو اسم العميل" className="w-full h-11 rounded-2xl border border-gray-200 bg-white px-4" />
      {data && (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-white p-3.5">
            <div className="text-xs text-white/80">المبيعات</div>
            <div className="text-xl font-extrabold">
              <Amount v={total} plain />
            </div>
            <div className="text-[11px] text-white/75">{done.length} فاتورة</div>
          </div>
          {showProfit ? (
            <div className="rounded-2xl bg-white border border-gray-100 p-3.5">
              <div className="text-xs text-gray-500">مجمل الربح</div>
              <div className="text-xl font-extrabold">
                <Amount v={profit} />
              </div>
              <div className="text-[11px] text-gray-500">قبل المصروفات</div>
            </div>
          ) : (
            <div className="rounded-2xl bg-white border border-gray-100 p-3.5">
              <div className="text-xs text-gray-500">متوسط الفاتورة</div>
              <div className="text-xl font-extrabold">
                <Amount v={done.length ? total / done.length : 0} />
              </div>
            </div>
          )}
        </div>
      )}
      {!data && error ? (
        <MError msg={error} onRetry={reload} />
      ) : !data ? (
        <Skeleton rows={5} />
      ) : (
        <MCard className={loading ? 'opacity-60' : ''}>
          {rows.length === 0 ? (
            <div className="p-6 text-center text-gray-500">لا توجد فواتير في هذه الفترة</div>
          ) : (
            <div className="divide-y divide-gray-100">
              {rows.slice(0, 300).map((s) => (
                <Link key={s.id} to={`/m/invoice/${s.id}`} className="flex items-center justify-between px-4 py-3 active:bg-gray-50" data-invoice-row={s.id}>
                  <div className="min-w-0">
                    <div className="font-bold num">
                      {s.invoiceNumber}
                      {ST[s.status]?.[0] && <span className={cx('text-[11px] rounded-full px-2 py-0.5 ms-2', ST[s.status][1])}>{ST[s.status][0]}</span>}
                      {s.returnsTotal > 0 && <span className="text-[11px] rounded-full px-2 py-0.5 ms-1 bg-amber-100 text-amber-800">مرتجع</span>}
                    </div>
                    <div className="text-[11px] text-gray-500 truncate">
                      {range.from === range.to ? TIME.format(new Date(s.createdAt)) : fdt(s.createdAt)} · {s.userName} · {s.itemsCount} صنف
                      {s.customerName ? ` · ${s.customerName}` : ''}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className={cx('font-extrabold', s.status === 'CANCELLED' && 'line-through text-gray-400')}>
                      <Amount v={s.total} />
                    </div>
                    {s.due > 0 && <div className="text-[11px] text-amber-700">آجل {money(s.due)}</div>}
                    {s.profit !== undefined && s.status === 'COMPLETED' && <div className="text-[11px] text-gray-500">ربح {money(s.profit)}</div>}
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

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={cx('shrink-0 h-9 px-4 rounded-full text-sm font-bold border', on ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-200')}>
      {children}
    </button>
  );
}

export function InvoiceDetail() {
  const { id } = useParams();
  const { settings } = useAuth();
  const { data: s, error, reload } = useFetch<any>(`/sales/${id}`);
  useLive(['sales'], reload);
  if (!s && error) return <MError msg={error} onRetry={reload} />;
  if (!s) return <Skeleton rows={4} />;
  const cancelled = s.status === 'CANCELLED';
  return (
    <div className="space-y-3 pb-6">
      <div className="flex items-center gap-2">
        <Link to="/m/invoices" className="w-10 h-10 rounded-full bg-white border border-gray-200 flex items-center justify-center" aria-label="رجوع">
          →
        </Link>
        <h1 className="text-lg font-extrabold num flex-1">{s.invoiceNumber}</h1>
        {cancelled && <span className="text-xs rounded-full px-2 py-1 bg-red-100 text-red-700 font-bold">ملغاة</span>}
        <button onClick={() => openWhatsApp(s.customerPhone, saleText(s, settings))} className="h-10 px-3 rounded-xl bg-green-600 text-white text-sm font-bold" data-wa>
          📲 واتساب
        </button>
      </div>
      <MCard>
        <div className="p-4 grid grid-cols-2 gap-y-2 text-sm">
          <span className="text-gray-500">الوقت</span>
          <b>{fdt(s.createdAt)}</b>
          <span className="text-gray-500">الكاشير</span>
          <b>{s.userName}</b>
          {s.customerName && (
            <>
              <span className="text-gray-500">العميل</span>
              <b>{s.customerName}</b>
            </>
          )}
        </div>
        {cancelled && (
          <div className="mx-4 mb-4 rounded-xl bg-red-50 text-red-800 text-xs p-2.5">
            أُلغيت {fdt(s.cancelledAt)} بواسطة {s.cancelledByName ?? '—'} — السبب: {s.cancelReason}
          </div>
        )}
        {s.pendingCancelRequest && <div className="mx-4 mb-4 rounded-xl bg-amber-50 text-amber-800 text-xs p-2.5">✋ عليها طلب إلغاء بانتظار الموافقة</div>}
      </MCard>

      <MCard title={`الأصناف (${s.items.length})`}>
        <div className="divide-y divide-gray-100">
          {s.items.map((i: any) => (
            <div key={i.id} className="px-4 py-2.5 text-sm" data-invoice-item>
              <div className="flex justify-between gap-2">
                <b className="truncate">{i.productName}</b>
                <b className="shrink-0">
                  <Amount v={i.lineTotal} />
                </b>
              </div>
              <div className="text-[11px] text-gray-500">
                {i.packs ? (
                  <>
                    {qty(i.packs)} {i.packName} ({qty(i.packSize)} قطعة) × {money(i.unitPrice * i.packSize)}
                    {i.location === 'WAREHOUSE' ? ' · من المخزن' : ''}
                  </>
                ) : (
                  <>
                    {qty(i.quantity)} {i.unitName} × {money(i.unitPrice)}
                  </>
                )}
                {i.discount > 0 && ` · خصم ${money(i.discount)}`}
                {i.returnedQty > 0 && <span className="text-amber-700"> · مرتجع {qty(i.returnedQty)} قطعة</span>}
                {i.costSnapshot !== undefined && ` · ربح ${money(i.lineTotal - i.costSnapshot * i.quantity)}`}
              </div>
            </div>
          ))}
        </div>
      </MCard>

      <MCard>
        <div className="p-4 space-y-1.5 text-sm">
          <Row l="مجموع الأصناف" v={s.subtotal} />
          {s.discount > 0 && <Row l="خصم الفاتورة" v={-s.discount} />}
          {s.tax > 0 && <Row l="الضريبة" v={s.tax} />}
          <div className="flex justify-between text-lg font-extrabold border-t border-gray-100 pt-2">
            <span>الإجمالي</span>
            <Amount v={s.total} />
          </div>
          <Row l="المدفوع" v={s.paid} />
          {s.due > 0 && <Row l="آجل على العميل" v={s.due} />}
          {s.profit !== undefined && !cancelled && <Row l="مجمل الربح" v={s.profit} strong />}
        </div>
      </MCard>

      {s.payments?.length > 0 && (
        <MCard title="الدفع">
          <div className="divide-y divide-gray-100">
            {s.payments.map((p: any, k: number) => (
              <div key={k} className="px-4 py-2 flex justify-between text-sm">
                <span>{p.method}</span>
                <b>
                  <Amount v={p.amount} />
                </b>
              </div>
            ))}
          </div>
        </MCard>
      )}

      {s.returns?.length > 0 && (
        <MCard title="المرتجعات">
          <div className="divide-y divide-gray-100">
            {s.returns.map((r: any) => (
              <div key={r.id} className="px-4 py-2 text-sm">
                <div className="flex justify-between">
                  <b className="num">{r.returnNumber}</b>
                  <b className="text-red-700">
                    <Amount v={r.totalRefund} />
                  </b>
                </div>
                <div className="text-[11px] text-gray-500">
                  {r.userName} · {fdt(r.createdAt)} · {r.reason}
                </div>
              </div>
            ))}
          </div>
        </MCard>
      )}
    </div>
  );
}

function Row({ l, v, strong }: { l: string; v: number; strong?: boolean }) {
  return (
    <div className={cx('flex justify-between', strong && 'font-extrabold text-brand-800')}>
      <span className={strong ? '' : 'text-gray-600'}>{l}</span>
      <Amount v={v} />
    </div>
  );
}
