import { createContext, forwardRef, useCallback, useContext, useEffect, useRef, useState, ReactNode, ButtonHTMLAttributes, InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { get } from './api';
import { PRIORITY, useShortcuts } from './shortcuts';

// ═════════ تنسيق ═════════
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf3 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
export const money = (n: number | null | undefined) => nf2.format(Number(n ?? 0));
export const qty = (n: number | null | undefined) => nf3.format(Number(n ?? 0));
const dtf = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' });
const dttf = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
export const fdate = (d?: string | Date | null) => (d ? dtf.format(new Date(d)) : '—');
export const fdt = (d?: string | Date | null) => (d ? dttf.format(new Date(d)) : '—');
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const daysAgo = (n: number) => {
  const d = new Date(Date.now() - n * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Money({ v, className, cur = true }: { v: number | null | undefined; className?: string; cur?: boolean }) {
  const n = Number(v ?? 0);
  return (
    <span className={cx('num', n < 0 && 'text-red-600', className)}>
      {money(n)}
      {cur && <span className="text-[0.75em] text-gray-400 ms-1">ج.م</span>}
    </span>
  );
}

// ═════════ عناصر أساسية ═════════
type BtnVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success' | 'outline';
export function Button({ variant = 'primary', size = 'md', loading, className, children, disabled, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' | 'lg' | 'xl'; loading?: boolean }) {
  const v: Record<BtnVariant, string> = {
    primary: 'bg-brand-700 hover:bg-brand-800 text-white shadow-sm',
    success: 'bg-brand-600 hover:bg-brand-700 text-white shadow-sm',
    secondary: 'bg-gray-100 hover:bg-gray-200 text-gray-800',
    outline: 'border border-gray-300 hover:bg-gray-50 text-gray-700 bg-white',
    danger: 'bg-red-600 hover:bg-red-700 text-white shadow-sm',
    ghost: 'hover:bg-gray-100 text-gray-700',
  };
  const s = { sm: 'px-2.5 py-1 text-sm', md: 'px-4 py-2 text-sm', lg: 'px-5 py-2.5 text-base', xl: 'px-6 py-4 text-xl' }[size];
  return (
    <button {...p} disabled={disabled || loading} className={cx('inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer', v[variant], s, className)}>
      {loading && <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />}
      {children}
    </button>
  );
}

const inputCls = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100 disabled:bg-gray-50';
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} {...p} className={cx(inputCls, className)} />);
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={2} {...p} className={cx(inputCls, className)} />;
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className={cx(inputCls, 'pe-8', className)}>
    {children}
  </select>
);
export function Field({ label, hint, children, className, required }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string; required?: boolean }) {
  return (
    <label className={cx('block', className)}>
      <span className="block text-sm font-medium text-gray-700 mb-1">
        {label}
        {required && <span className="text-red-500"> *</span>}
      </span>
      {children}
      {hint && <span className="block text-xs text-gray-500 mt-1">{hint}</span>}
    </label>
  );
}
export function Check({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cx('inline-flex items-center gap-2 text-sm select-none', disabled ? 'opacity-50' : 'cursor-pointer')}>
      <input type="checkbox" className="w-4 h-4 accent-brand-700" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export const Card = ({ children, className, title, actions }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode }) => (
  <div className={cx('bg-white rounded-xl border border-gray-200 shadow-sm', className)}>
    {(title || actions) && (
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-100">
        <h3 className="font-bold text-gray-800">{title}</h3>
        <div className="flex gap-2 items-center">{actions}</div>
      </div>
    )}
    {children}
  </div>
);

export function Stat({ label, value, tone = 'default', sub, icon }: { label: string; value: ReactNode; tone?: 'default' | 'green' | 'red' | 'amber' | 'blue'; sub?: ReactNode; icon?: string }) {
  const t = { default: 'text-gray-900', green: 'text-brand-700', red: 'text-red-600', amber: 'text-amber-600', blue: 'text-sky-700' }[tone];
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
      <div className="flex items-center justify-between text-sm text-gray-500">
        <span>{label}</span>
        {icon && <span className="text-lg">{icon}</span>}
      </div>
      <div className={cx('text-2xl font-bold mt-1', t)}>{value}</div>
      {sub && <div className="text-xs text-gray-500 mt-1">{sub}</div>}
    </div>
  );
}

export function Badge({ children, tone = 'gray' }: { children: ReactNode; tone?: 'gray' | 'green' | 'red' | 'amber' | 'blue' }) {
  const t = { gray: 'bg-gray-100 text-gray-700', green: 'bg-brand-100 text-brand-800', red: 'bg-red-100 text-red-700', amber: 'bg-amber-100 text-amber-800', blue: 'bg-sky-100 text-sky-800' }[tone];
  return <span className={cx('inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap', t)}>{children}</span>;
}

export const Spinner = ({ className }: { className?: string }) => (
  <div className={cx('flex justify-center py-10', className)}>
    <span className="w-8 h-8 border-4 border-brand-600 border-t-transparent rounded-full animate-spin" />
  </div>
);
export const Empty = ({ children = 'لا توجد بيانات' }: { children?: ReactNode }) => <div className="text-center text-gray-400 py-10">{children}</div>;
export const ErrorBox = ({ children }: { children: ReactNode }) => (children ? <div className="rounded-lg bg-red-50 border border-red-200 text-red-700 px-3 py-2 text-sm">{children}</div> : null);

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-5 no-print">
      <div>
        <h1 className="text-2xl font-extrabold text-gray-900">{title}</h1>
        {sub && <p className="text-sm text-gray-500 mt-0.5">{sub}</p>}
      </div>
      <div className="flex flex-wrap gap-2 items-center">{actions}</div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; hidden?: boolean }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div className="flex gap-1 border-b border-gray-200 mb-4 overflow-x-auto no-print">
      {tabs
        .filter((t) => !t.hidden)
        .map((t) => (
          <button key={t.key} onClick={() => onChange(t.key)} className={cx('px-4 py-2 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap cursor-pointer', value === t.key ? 'border-brand-700 text-brand-800' : 'border-transparent text-gray-500 hover:text-gray-800')}>
            {t.label}
          </button>
        ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  // Esc يغلق النافذة الأعلى فقط، والنافذة المفتوحة تمنع اختصارات الصفحة خلفها
  useShortcuts({ escape: () => onClose() }, { priority: PRIORITY.modal, exclusive: true, enabled: open });
  if (!open) return null;
  const w = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto print-full" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('bg-white rounded-2xl shadow-xl w-full my-8 print-full', w)}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-100">
          <h2 className="text-lg font-bold">{title}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-2xl leading-none cursor-pointer no-print" aria-label="إغلاق">
            ×
          </button>
        </div>
        <div className="p-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 px-5 py-3 border-t border-gray-100 bg-gray-50 rounded-b-2xl no-print">{footer}</div>}
      </div>
    </div>
  );
}

export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const preset = (f: string, t: string) => onChange(f, t);
  const d = new Date();
  const monthStart = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  return (
    <div className="flex flex-wrap items-center gap-2 no-print">
      <Input type="date" value={from} onChange={(e) => onChange(e.target.value, to)} className="!w-40" />
      <span className="text-gray-400">إلى</span>
      <Input type="date" value={to} onChange={(e) => onChange(from, e.target.value)} className="!w-40" />
      <Button variant="outline" size="sm" onClick={() => preset(today(), today())}>
        اليوم
      </Button>
      <Button variant="outline" size="sm" onClick={() => preset(daysAgo(6), today())}>
        7 أيام
      </Button>
      <Button variant="outline" size="sm" onClick={() => preset(monthStart, today())}>
        هذا الشهر
      </Button>
    </div>
  );
}

// ═════════ رسائل منبثقة ═════════
type Toast = { id: number; msg: string; tone: 'ok' | 'err' | 'info' };
const ToastCtx = createContext<{ ok: (m: string) => void; err: (m: unknown) => void; info: (m: string) => void }>(null as any);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((msg: string, tone: Toast['tone']) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === 'err' ? 7000 : 3500);
  }, []);
  const api = {
    ok: (m: string) => push(m, 'ok'),
    info: (m: string) => push(m, 'info'),
    err: (e: unknown) => push(typeof e === 'string' ? e : (e as any)?.message ?? 'حدث خطأ', 'err'),
  };
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="fixed bottom-4 left-4 z-[100] flex flex-col gap-2 w-96 max-w-[calc(100vw-2rem)] no-print">
        {items.map((t) => (
          <div key={t.id} className={cx('rounded-xl px-4 py-3 shadow-lg text-sm font-semibold text-white', t.tone === 'ok' ? 'bg-brand-700' : t.tone === 'err' ? 'bg-red-600' : 'bg-gray-800')}>
            {t.tone === 'ok' ? '✓ ' : t.tone === 'err' ? '⚠ ' : ''}
            {t.msg}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ═════════ نافذة إدخال/تأكيد ═════════
type PromptOpts = { title: string; message?: ReactNode; input?: string; required?: boolean; confirmText?: string; danger?: boolean };
const PromptCtx = createContext<(o: PromptOpts) => Promise<string | null>>(null as any);
/** يعيد النص المدخل (أو '' للتأكيد بدون إدخال) أو null عند الإلغاء */
export const usePrompt = () => useContext(PromptCtx);

export function PromptProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(PromptOpts & { resolve: (v: string | null) => void }) | null>(null);
  const [val, setVal] = useState('');
  const ask = useCallback((o: PromptOpts) => new Promise<string | null>((resolve) => {
    setVal('');
    setState({ ...o, resolve });
  }), []);
  const done = (v: string | null) => {
    state?.resolve(v);
    setState(null);
  };
  return (
    <PromptCtx.Provider value={ask}>
      {children}
      <Modal
        open={!!state}
        onClose={() => done(null)}
        title={state?.title}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => done(null)}>
              تراجع
            </Button>
            <Button autoFocus={!state?.input} variant={state?.danger ? 'danger' : 'primary'} disabled={!!state?.input && state?.required !== false && val.trim().length < 3} onClick={() => done(val.trim())}>
              {state?.confirmText ?? 'تأكيد'}
            </Button>
          </>
        }
      >
        {state?.message && <div className="text-gray-700 mb-3 whitespace-pre-line leading-7">{state.message}</div>}
        {state?.input && (
          <Field label={state.input}>
            <Textarea autoFocus value={val} onChange={(e) => setVal(e.target.value)} />
          </Field>
        )}
      </Modal>
    </PromptCtx.Provider>
  );
}

// ═════════ جلب البيانات ═════════
export function useFetch<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const my = ++seq.current;
    setLoading(true);
    try {
      const d = await get<T>(path);
      if (my === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e: any) {
      if (my === seq.current) setError(e.message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

// ═════════ تصدير Excel / طباعة ═════════
export function exportCSV(filename: string, columns: { key: string; label: string }[], rows: any[]) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(r[c.key])).join(','))];
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${filename}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function ExportButtons({ filename, columns, rows }: { filename: string; columns: { key: string; label: string }[]; rows: any[] }) {
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => exportCSV(filename, columns, rows)} disabled={!rows.length}>
        ⬇ Excel
      </Button>
      <Button variant="outline" size="sm" onClick={() => window.print()}>
        🖨 طباعة / PDF
      </Button>
    </>
  );
}

/** طباعة مستند HTML في نافذة مستقلة (فاتورة حرارية أو كشف حساب A4) */
export function printDocument(html: string, opts: { widthMm?: number; title?: string } = {}) {
  const w = window.open('', '_blank', 'width=420,height=640');
  if (!w) {
    alert('اسمح بالنوافذ المنبثقة لهذا الموقع حتى تعمل الطباعة');
    return;
  }
  const page = opts.widthMm ? `@page { size: ${opts.widthMm}mm auto; margin: 2mm; } body { width: ${opts.widthMm - 4}mm; }` : '@page { size: A4; margin: 12mm; }';
  w.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${opts.title ?? 'طباعة'}</title>
  <style>
    ${page}
    body { font-family: 'Cairo', Tahoma, Arial, sans-serif; color: #000; margin: 0; font-size: 12px; }
    h1,h2,h3 { margin: 4px 0; } .c { text-align: center; } .muted { color: #444; }
    table { width: 100%; border-collapse: collapse; } th, td { padding: 3px 2px; text-align: start; vertical-align: top; }
    thead th { border-bottom: 1px dashed #000; } .tot td { border-top: 1px dashed #000; font-weight: bold; }
    .n { direction: ltr; unicode-bidi: isolate; text-align: end; white-space: nowrap; } hr { border: 0; border-top: 1px dashed #000; }
    .a4 table, .a4 th, .a4 td { border: 1px solid #999; padding: 5px; } .a4 { font-size: 13px; }
  </style></head><body>${html}</body></html>`);
  w.document.close();
  // الطباعة تُدار من النافذة الأصلية (سياسة الأمان تمنع السكربتات داخل نافذة الطباعة)
  w.onafterprint = () => w.close();
  setTimeout(() => {
    w.focus();
    w.print();
  }, 300);
}

export const escapeHtml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ═════════ صور المنتجات وألوان التصنيفات ═════════
export const imageUrl = (fileName: string) => `/api/product-images/file/${encodeURIComponent(fileName)}`;

/** يغمّق أو يفتّح لونًا سداسيًا (amount بين -1 و 1) — لنص مقروء فوق خلفية بلون التصنيف */
export function shade(hex: string, amount: number) {
  const n = parseInt((hex || '#64748b').slice(1), 16);
  const ch = (v: number) => Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount);
  const r = ch((n >> 16) & 255), g = ch((n >> 8) & 255), b = ch(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** أيقونة عبوة منظف — تظهر عند عدم وجود صورة أو تعذر تحميلها */
export function ProductIcon({ color = '#64748b', size = 44 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="19" y="4" width="10" height="7" rx="2" fill={color} opacity="0.85" />
      <path d="M17 11h14l3 7v22a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V18l3-7z" fill={color} opacity="0.22" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      <rect x="18" y="24" width="12" height="9" rx="1.5" fill="white" stroke={color} strokeWidth="1.5" />
      <circle cx="35" cy="9" r="2" fill={color} opacity="0.5" />
      <circle cx="39" cy="14" r="1.5" fill={color} opacity="0.4" />
    </svg>
  );
}

/** صورة المنتج مع بديل آمن: بدون صورة أو صورة مفقودة → أيقونة بلون التصنيف */
export function ProductImage({ path, color = '#64748b', className, iconSize = 44, alt = '' }: { path?: string | null; color?: string; className?: string; iconSize?: number; alt?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [path]);
  if (!path || failed)
    return (
      <div className={cx('flex items-center justify-center', className)} style={{ background: `${color}14` }}>
        <ProductIcon color={color} size={iconSize} />
      </div>
    );
  return <img src={imageUrl(path)} alt={alt} loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} className={cx('object-contain', className)} />;
}

export function CategoryBadge({ name, color }: { name?: string | null; color?: string }) {
  const c = color || '#64748b';
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold max-w-full" style={{ background: `${c}1f`, color: shade(c, -0.45) }}>
      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: c }} />
      <span className="truncate">{name || 'بدون تصنيف'}</span>
    </span>
  );
}

export const CATEGORY_PALETTE = [
  { color: '#3b82f6', name: 'أزرق' },
  { color: '#10b981', name: 'أخضر' },
  { color: '#8b5cf6', name: 'بنفسجي' },
  { color: '#f97316', name: 'برتقالي' },
  { color: '#06b6d4', name: 'سماوي' },
  { color: '#ca8a04', name: 'ذهبي' },
  { color: '#ec4899', name: 'وردي' },
  { color: '#ef4444', name: 'أحمر' },
  { color: '#64748b', name: 'رمادي' },
];
