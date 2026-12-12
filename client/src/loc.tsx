// لغة بصرية ثابتة في كل البرنامج: المحل = أخضر 🏪 بالقطعة، المخزن = أزرق 🏬 بالكرتونة.
// + علامة «؟» للشرح السريع، و«شرح أول مرة» يتقفل بـ«فهمت» ويتفتكر لكل مستخدم (على أي جهاز).
import { ReactNode, useEffect, useRef, useState } from 'react';
import { post } from './api';
import { useAuth } from './auth';
import { cx, qty } from './ui';

export type Loc = 'SHOP' | 'WAREHOUSE' | 'ALL';

export const LOC = {
  SHOP: { label: 'المحل', icon: '🏪', unit: 'بالقطعة', pill: 'bg-green-100 text-green-800', solid: 'bg-green-600 text-white', border: 'border-green-600', text: 'text-green-800', soft: 'bg-green-50' },
  WAREHOUSE: { label: 'المخزن', icon: '🏬', unit: 'بالكرتونة', pill: 'bg-blue-100 text-blue-800', solid: 'bg-blue-600 text-white', border: 'border-blue-600', text: 'text-blue-800', soft: 'bg-blue-50' },
  ALL: { label: 'الكل', icon: '', unit: '', pill: 'bg-gray-100 text-gray-800', solid: 'bg-gray-700 text-white', border: 'border-gray-500', text: 'text-gray-800', soft: 'bg-gray-50' },
} as const;

/** ألوان الحالة الثابتة: ناقص برتقالي، خلص أحمر */
export const STATUS = { low: 'bg-orange-100 text-orange-800', out: 'bg-red-100 text-red-800', none: 'bg-gray-100 text-gray-400' };

/** «3 كرتونة (24) + 1 كرتونة (12)» */
export function packsText(warehouse?: { packs: number; packSize: number }[], packages?: { name: string; pieces: number }[]) {
  const w = (warehouse ?? []).filter((x) => x.packs);
  return w.map((x) => (x.packSize === 1 ? `${qty(x.packs)} قطعة فكة` : `${qty(x.packs)} ${packages?.find((k) => k.pieces === x.packSize)?.name ?? 'كرتونة'} (${qty(x.packSize)})`)).join(' + ');
}
export const packName = (packages: { name: string; pieces: number }[] | undefined, size: number) => size === 1 ? 'قطعة فكة' : packages?.find((k) => k.pieces === size)?.name ?? 'كرتونة';

/** شارة المكان: نفس الشكل في كل الشاشات */
export function LocBadge({ loc, children, status, className }: { loc: 'SHOP' | 'WAREHOUSE'; children?: ReactNode; status?: 'low' | 'out' | 'none'; className?: string }) {
  const L = LOC[loc];
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-sm font-bold whitespace-nowrap', status ? STATUS[status] : L.pill, className)} data-loc={loc}>
      {children ?? (
        <>
          {L.icon} {L.label}
        </>
      )}
    </span>
  );
}

/** علامة «؟»: شرح سطر أو اتنين — بالوقوف عليها بالماوس أو بلمسها في الموبايل */
export function Help({ children, className }: { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <span ref={ref} className={cx('relative inline-flex align-middle', className)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" onClick={(e) => (e.stopPropagation(), setOpen((v) => !v))} className="w-5 h-5 rounded-full bg-gray-200 text-gray-700 text-xs font-extrabold leading-5 text-center cursor-help" aria-label="شرح" data-help>
        ؟
      </button>
      {open && (
        <span role="tooltip" className="absolute z-50 top-6 start-0 w-64 rounded-xl bg-gray-900 text-white text-xs font-normal leading-5 p-3 shadow-lg whitespace-normal text-start">
          {children}
        </span>
      )}
    </span>
  );
}

/** شرح أول مرة: يظهر لحد ما المستخدم يدوس «فهمت»، ويتفتكر في حسابه (مش في المتصفح بس) */
export function FirstTip({ id, children, tone = 'green' }: { id: string; children: ReactNode; tone?: 'green' | 'blue' }) {
  const { user, setUser } = useAuth();
  const [hidden, setHidden] = useState(false);
  if (!user || hidden || user.seenTips?.includes(id)) return null;
  const dismiss = async () => {
    setHidden(true);
    try {
      const r = await post<{ seenTips: string[] }>('/auth/tips', { id });
      setUser({ ...user, seenTips: r.seenTips });
    } catch {
      /* حتى لو فشل الحفظ، نخفيه للجلسة دي */
    }
  };
  return (
    <div className={cx('rounded-xl border px-4 py-3 text-sm flex items-start justify-between gap-3 mb-3', tone === 'blue' ? 'bg-blue-50 border-blue-200 text-blue-900' : 'bg-emerald-50 border-emerald-200 text-emerald-900')} data-tip={id}>
      <div className="leading-6">💡 {children}</div>
      <button type="button" onClick={dismiss} className="shrink-0 rounded-lg border border-current/30 px-3 py-1 text-xs font-bold bg-white/70 cursor-pointer">
        فهمت
      </button>
    </div>
  );
}

/** تبويبات المكان (محل / مخزن / كل) بإطار ملون للمحتوى */
export function LocTabs({ value, onChange, counts, showAll = true }: { value: Loc; onChange: (l: Loc) => void; counts?: Partial<Record<Loc, number>>; showAll?: boolean }) {
  const keys: Loc[] = showAll ? ['SHOP', 'WAREHOUSE', 'ALL'] : ['SHOP', 'WAREHOUSE'];
  return (
    <div className="flex gap-1.5" role="tablist">
      {keys.map((k) => {
        const L = LOC[k];
        const on = value === k;
        return (
          <button
            key={k}
            role="tab"
            aria-selected={on}
            onClick={() => onChange(k)}
            data-loc-tab={k}
            className={cx('px-5 py-2.5 rounded-t-xl text-base font-extrabold border-2 border-b-0 cursor-pointer whitespace-nowrap', on ? cx('bg-white', L.border, L.text) : 'bg-gray-100 border-transparent text-gray-500 hover:text-gray-800')}
          >
            {L.icon} {L.label}
            {counts?.[k] != null && <span className="ms-2 text-xs font-bold rounded-full bg-white px-2 py-0.5 num">{counts[k]}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function useStoredLoc(key: string, fallback: Loc): [Loc, (l: Loc) => void] {
  const [v, setV] = useState<Loc>(() => {
    try {
      const s = localStorage.getItem(key) as Loc | null;
      return s === 'SHOP' || s === 'WAREHOUSE' || s === 'ALL' ? s : fallback;
    } catch {
      return fallback;
    }
  });
  const set = (l: Loc) => {
    setV(l);
    try {
      localStorage.setItem(key, l);
    } catch {
      /* */
    }
  };
  return [v, set];
}
