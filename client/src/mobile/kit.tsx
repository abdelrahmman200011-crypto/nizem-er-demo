// عناصر واجهة الموبايل — أزرار كبيرة، بطاقات واضحة، وألوان هوية Nizem ER
import { ReactNode, useEffect, useState } from 'react';
import { qs } from '../api';
import { useLive } from '../live';
import { cx, daysAgo, money, today, useFetch } from '../ui';

export function MCard({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('bg-white rounded-2xl shadow-sm border border-gray-100', className)}>
      {(title || action) && (
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
          <h2 className="font-bold text-gray-800 text-[15px]">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

const TONES = {
  green: 'from-brand-600 to-brand-800 text-white',
  white: 'bg-white text-gray-900 border border-gray-100',
  red: 'bg-red-50 text-red-800 border border-red-100',
  amber: 'bg-amber-50 text-amber-900 border border-amber-100',
  blue: 'bg-sky-50 text-sky-900 border border-sky-100',
};

export function Kpi({ label, value, sub, tone = 'white', icon, big }: { label: string; value: ReactNode; sub?: ReactNode; tone?: keyof typeof TONES; icon?: string; big?: boolean }) {
  return (
    <div className={cx('rounded-2xl p-3.5 shadow-sm', tone === 'green' ? 'bg-gradient-to-br' : '', TONES[tone], big && 'col-span-2')}>
      <div className={cx('text-xs font-semibold flex items-center gap-1', tone === 'green' ? 'text-white/80' : 'text-gray-500')}>
        {icon && <span className="text-base leading-none">{icon}</span>}
        {label}
      </div>
      <div className={cx('font-extrabold num mt-1 leading-tight', big ? 'text-3xl' : 'text-xl')}>{value}</div>
      {sub && <div className={cx('text-[11px] mt-1', tone === 'green' ? 'text-white/75' : 'text-gray-500')}>{sub}</div>}
    </div>
  );
}

/** مبلغ بخط واضح مع «ج.م» صغيرة */
export function Amount({ v, plain }: { v: number | null | undefined; plain?: boolean }) {
  const n = Number(v ?? 0);
  return (
    <span className={cx('num', !plain && n < 0 && 'text-red-600')} dir="ltr">
      {money(n)}
      <span className="text-[0.6em] opacity-60 ms-1">ج.م</span>
    </span>
  );
}

// ───────── اختيار الفترة ─────────
export interface Range {
  key: string;
  from: string;
  to: string;
  label: string;
}

const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function presetRange(key: string): Range {
  const now = new Date();
  switch (key) {
    case 'yesterday':
      return { key, from: daysAgo(1), to: daysAgo(1), label: 'أمس' };
    case '7d':
      return { key, from: daysAgo(6), to: today(), label: 'آخر 7 أيام' };
    case 'month':
      return { key, from: fmt(new Date(now.getFullYear(), now.getMonth(), 1)), to: today(), label: 'هذا الشهر' };
    case 'lastMonth':
      return { key, from: fmt(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: fmt(new Date(now.getFullYear(), now.getMonth(), 0)), label: 'الشهر الماضي' };
    case 'year':
      return { key, from: fmt(new Date(now.getFullYear(), 0, 1)), to: today(), label: 'هذه السنة' };
    default:
      return { key: 'today', from: today(), to: today(), label: 'اليوم' };
  }
}

const PRESETS = ['today', 'yesterday', '7d', 'month', 'lastMonth', 'year'];

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const [custom, setCustom] = useState(value.key === 'custom');
  return (
    <div className="space-y-2">
      <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 pb-1">
        {PRESETS.map((k) => {
          const r = presetRange(k);
          const on = value.key === k && !custom;
          return (
            <button
              key={k}
              onClick={() => (setCustom(false), onChange(r))}
              className={cx('shrink-0 h-10 px-4 rounded-full text-sm font-bold border transition active:scale-95', on ? 'bg-brand-700 text-white border-brand-700' : 'bg-white text-gray-700 border-gray-200')}
            >
              {r.label}
            </button>
          );
        })}
        <button onClick={() => setCustom(true)} className={cx('shrink-0 h-10 px-4 rounded-full text-sm font-bold border', custom ? 'bg-brand-700 text-white border-brand-700' : 'bg-white text-gray-700 border-gray-200')}>
          📅 فترة أخرى
        </button>
      </div>
      {custom && (
        <div className="grid grid-cols-2 gap-2 bg-white rounded-2xl p-3 border border-gray-100">
          <label className="text-xs text-gray-500">
            من
            <input type="date" className="mt-1 w-full h-11 rounded-xl border border-gray-200 px-2 text-sm num" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ key: 'custom', from: e.target.value, to: value.to, label: 'فترة مخصصة' })} />
          </label>
          <label className="text-xs text-gray-500">
            إلى
            <input type="date" className="mt-1 w-full h-11 rounded-xl border border-gray-200 px-2 text-sm num" value={value.to} min={value.from} max={today()} onChange={(e) => e.target.value && onChange({ key: 'custom', from: value.from, to: e.target.value, label: 'فترة مخصصة' })} />
          </label>
        </div>
      )}
    </div>
  );
}

/** ملخص الموبايل لفترة، يتحدث لحظيًا عند أي بيع أو مصروف */
export function useOverview(range: Range) {
  const f = useFetch<any>(`/mobile/overview${qs({ from: range.from, to: range.to })}`);
  useLive(['sales', 'stock', 'cash', 'customers', 'purchases'], f.reload);
  return f;
}

/** شريط يظهر عند انقطاع الاتصال — الأرقام المعروضة هي آخر ما وصل من الخادم */
export function OfflineBar() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const on = (e: Event) => setOnline((e as CustomEvent).detail !== false);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('net:status', on);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    if (!navigator.onLine) setOnline(false);
    return () => {
      window.removeEventListener('net:status', on);
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  if (online) return null;
  return <div className="bg-amber-500 text-white text-center text-sm font-bold py-1.5 px-3">⚠ غير متصل بالمحل — الأرقام المعروضة آخر ما وصل، وستتحدث تلقائيًا عند عودة الاتصال</div>;
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 animate-pulse">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-20 rounded-2xl bg-gray-200/70" />
      ))}
    </div>
  );
}

export function MError({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return (
    <div className="bg-red-50 border border-red-100 text-red-800 rounded-2xl p-4 text-sm">
      <div className="font-bold mb-1">تعذّر تحميل البيانات</div>
      <div>{msg}</div>
      {onRetry && (
        <button onClick={onRetry} className="mt-3 h-11 px-5 rounded-xl bg-red-600 text-white font-bold active:scale-95">
          إعادة المحاولة
        </button>
      )}
    </div>
  );
}

const AGO = new Intl.RelativeTimeFormat('ar', { numeric: 'auto' });
export function ago(d?: string | Date | null) {
  if (!d) return '—';
  const s = (new Date(d).getTime() - Date.now()) / 1000;
  const a = Math.abs(s);
  if (a < 60) return 'الآن';
  if (a < 3600) return AGO.format(Math.round(s / 60), 'minute');
  if (a < 86400) return AGO.format(Math.round(s / 3600), 'hour');
  return AGO.format(Math.round(s / 86400), 'day');
}
