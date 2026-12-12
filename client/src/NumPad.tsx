// لوحة أرقام على الشاشة للكميات والمبالغ — تعمل بالماوس أو بلوحة المفاتيح
import { useEffect, useState } from 'react';
import { PRIORITY, useShortcuts } from './shortcuts';
import { cx, money } from './ui';

export interface NumPadRequest {
  title: string;
  value: number | string;
  decimals?: boolean;
  quick?: { label: string; value: number }[];
  hint?: string;
  onConfirm: (n: number) => void;
}

export function NumPad({ req, onClose }: { req: NumPadRequest | null; onClose: () => void }) {
  const [text, setText] = useState('');
  const [fresh, setFresh] = useState(true); // أول رقم يُكتب يستبدل القيمة القديمة
  useEffect(() => {
    if (req) {
      setText(String(req.value ?? ''));
      setFresh(true);
    }
  }, [req]);

  const press = (k: string) => {
    if (!req) return;
    setText((cur) => {
      const base = fresh ? '' : cur;
      if (k === 'C') return '';
      if (k === '⌫') return (fresh ? cur : cur).slice(0, -1);
      if (k === '.') return !req.decimals || base.includes('.') ? base : (base || '0') + '.';
      if (base.replace('.', '').length >= 9) return base;
      return base === '0' ? k : base + k;
    });
    setFresh(false);
  };
  const confirm = (v = text) => {
    if (!req) return;
    const n = Number(v);
    if (v === '' || !Number.isFinite(n)) return;
    req.onConfirm(n);
    onClose();
  };

  useShortcuts(
    {
      '*': (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return false;
        const k = e.key;
        if (/^[0-9٠-٩]$/.test(k)) press(String('0123456789٠١٢٣٤٥٦٧٨٩'.indexOf(k) % 10));
        else if (k === '.' || k === ',' || k === '٫') press('.');
        else if (k === 'Backspace') press('⌫');
        else if (k === 'Delete') press('C');
        else if (k === 'Enter') confirm();
        else if (k === 'Escape') onClose();
        else return false;
      },
    },
    { priority: PRIORITY.numpad, exclusive: true, enabled: !!req },
  );

  if (!req) return null;
  const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', req.decimals ? '.' : 'C', '0', '⌫'];
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 no-print" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-[360px] max-w-full bg-white rounded-2xl shadow-2xl p-4 select-none">
        <div className="flex justify-between items-center mb-2">
          <b className="text-lg">{req.title}</b>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-3xl leading-none w-10 h-10 cursor-pointer" aria-label="إغلاق">
            ×
          </button>
        </div>
        <div className={cx('rounded-xl border-2 px-4 py-3 text-end text-4xl font-extrabold num w-full', fresh ? 'border-brand-200 bg-brand-50 text-gray-500' : 'border-brand-600 bg-white text-gray-900')} dir="ltr">
          {text || '0'}
        </div>
        {req.hint && <div className="text-xs text-gray-500 mt-1">{req.hint}</div>}
        {req.quick && req.quick.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-3">
            {req.quick.map((q) => (
              <button key={q.label} onClick={() => confirm(String(q.value))} className="flex-1 min-w-[64px] rounded-lg border border-brand-200 bg-brand-50 hover:bg-brand-100 active:scale-95 py-2 text-sm font-bold text-brand-800 cursor-pointer">
                {q.label}
              </button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2 mt-3" dir="ltr">
          {keys.map((k) => (
            <button
              key={k}
              onClick={() => press(k)}
              className={cx(
                'h-16 rounded-xl text-2xl font-bold active:scale-95 transition cursor-pointer',
                k === '⌫' || k === 'C' ? 'bg-gray-200 hover:bg-gray-300 text-gray-700' : 'bg-gray-100 hover:bg-gray-200 text-gray-900',
              )}
            >
              {k}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2 mt-2">
          <button onClick={() => press('C')} className="h-14 rounded-xl bg-red-50 text-red-700 hover:bg-red-100 font-bold cursor-pointer active:scale-95">
            مسح
          </button>
          <button onClick={() => confirm()} disabled={text === ''} className="col-span-2 h-14 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xl font-extrabold cursor-pointer active:scale-95 disabled:opacity-40">
            ✔ تم
          </button>
        </div>
      </div>
    </div>
  );
}

/** أزرار مبالغ سريعة للدفع النقدي: المبلغ بالضبط ثم أقرب فئات أعلى منه */
export function cashQuick(total: number) {
  const out: { label: string; value: number }[] = [{ label: `بالضبط ${money(total)}`, value: total }];
  for (const step of [5, 10, 50, 100, 200, 500]) {
    const v = Math.ceil(total / step) * step;
    if (v > total && !out.some((o) => o.value === v)) out.push({ label: String(v), value: v });
    if (out.length >= 5) break;
  }
  return out;
}
