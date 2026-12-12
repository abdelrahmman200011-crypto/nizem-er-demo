// جلسة جرد: مسح الباركود ← عرض الكمية المسجلة ← إدخال الفعلية ← الفروق ← الإرسال / الاعتماد
import { FormEvent, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, post, put } from '../api';
import { useLive } from '../live';
import { cx, fdt, money, ProductImage, qty, useFetch, useToast } from '../ui';
import { COUNT_TONE } from './Counts';
import { Amount, MCard, MError, Skeleton } from './kit';
import { Detection } from './scanner/engine';
import Scanner from './scanner/Scanner';
import { matches } from '../search';

type Tab = 'count' | 'diffs' | 'items';

export default function CountSession() {
  const { id } = useParams();
  const toast = useToast();
  const nav = useNavigate();
  const { data: c, error, reload } = useFetch<any>(`/stock-counts/${id}`);
  useLive(['stock'], reload);
  const [tab, setTab] = useState<Tab>('count');
  const [sheet, setSheet] = useState<any | null>(null); // البند المفتوح للتعديل
  const [quick, setQuick] = useState(false); // كل مسحة = +1
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [askSize, setAskSize] = useState<{ code: string; productName: string; options: { name: string; pieces: number }[] } | null>(null);
  const inFlight = useRef(false);

  const items: any[] = c?.items ?? [];
  const diffs = useMemo(() => items.filter((i) => i.diff != null && Math.abs(i.diff) > 0.0005).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)), [items]);

  // حفظ كمية: القيمة كاملة + القيمة السابقة (آمن لإعادة الإرسال وعدّ جهازين معًا)
  const saveQty = async (item: any, actualQty: number | null) => {
    try {
      await put(`/stock-counts/${id}/items`, { items: [{ id: item.id, actualQty, prev: item.actualQty }] });
      await reload();
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'COUNT_CONFLICT') {
        toast.err('جهاز آخر عدّ نفس الصنف للتو — تم تحديث الكمية، راجعها');
        await reload();
      } else toast.err(e);
      return false;
    }
  };

  const scan = async (code: string, packSize?: number) => {
    code = code.trim();
    if (!code || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const r = await post<any>(`/stock-counts/${id}/scan`, { code, packSize });
      if (r.needPackSize) {
        setAskSize({ code, productName: r.productName, options: r.options });
        return;
      }
      if (!r.found) {
        toast.err(`الباركود ${r.code} غير مسجل${r.checkDigitOk === false ? ' (ربما قُرئ خطأ)' : ''} — سجّله من شاشة «مسح» أولًا`);
        return;
      }
      if (quick) {
        const next = (r.item.actualQty ?? 0) + 1;
        if (await saveQty(r.item, next)) setFlash(`${r.item.product.name}${r.item.packSize ? ` (كرتونة ${qty(r.item.packSize)})` : ''}: ${qty(next)} ${r.added ? '(أُضيف للجرد)' : '(+1)'}`);
      } else {
        setSheet(r.item);
      }
    } catch (e) {
      toast.err(e);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const action = async (path: string, okMsg: string) => {
    setBusy(true);
    try {
      const r = await post<any>(`/stock-counts/${id}/${path}`);
      toast.ok(path === 'approve' ? `تم اعتماد الجرد — تمت تسوية ${r.adjusted} صنف` : okMsg);
      setConfirmApprove(false);
      await reload();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };

  if (!c && error) return <MError msg={error} onRetry={reload} />;
  if (!c) return <Skeleton rows={4} />;
  const s = c.summary;
  const pct = s.items ? Math.round((s.counted / s.items) * 100) : 0;

  return (
    <div className="space-y-3 pb-24">
      <div className="flex items-center gap-2">
        <Link to="/m/count" className="w-10 h-10 rounded-full bg-white border border-gray-200 flex items-center justify-center" aria-label="رجوع">
          →
        </Link>
        <h1 className="text-lg font-extrabold flex-1">
          جرد #{c.id} <span className={cx('text-xs rounded-full px-2 py-0.5 ms-1 align-middle', COUNT_TONE[c.status])}>{c.statusName}</span>
        </h1>
      </div>

      <MCard>
        <div className="p-4">
          <div className="flex justify-between text-sm">
            <span>
              تم عدّ <b className="num">{s.counted}</b> من <b className="num">{s.items}</b> صنف
            </span>
            <b className="num">{pct}%</b>
          </div>
          <div className="h-2 bg-gray-100 rounded-full mt-1.5 overflow-hidden">
            <div className="h-full bg-brand-600 rounded-full transition-all" style={{ width: `${pct}%` }} />
          </div>
          <div className="grid grid-cols-3 gap-2 mt-3 text-center">
            <Mini label="أصناف بها فرق" v={String(s.withDiff)} tone={s.withDiff ? 'amber' : 'gray'} />
            <Mini label="زيادة" v={`+${qty(s.plus)}`} tone="green" />
            <Mini label="عجز" v={qty(s.minus)} tone="red" />
          </div>
          {s.diffValue !== undefined && (
            <div className="text-xs text-gray-600 mt-2">
              قيمة الفروق بالتكلفة: <b className={s.diffValue < 0 ? 'text-red-600' : 'text-brand-700'}><Amount v={s.diffValue} plain /></b>
            </div>
          )}
          {c.status === 'SUBMITTED' && <div className="mt-2 text-xs text-sky-800 bg-sky-50 rounded-lg p-2">أرسله {c.submittedByName} للاعتماد {fdt(c.submittedAt)}</div>}
          {c.status === 'APPROVED' && <div className="mt-2 text-xs text-emerald-800 bg-emerald-50 rounded-lg p-2">اعتمده {c.approvedByName} {fdt(c.approvedAt)} — تمت تسوية المخزون</div>}
        </div>
      </MCard>

      <div className="grid grid-cols-3 bg-white rounded-2xl p-1 border border-gray-100">
        {(
          [
            ['count', '📷 عدّ'],
            ['diffs', `الفروق (${diffs.length})`],
            ['items', `الأصناف (${s.items})`],
          ] as [Tab, string][]
        ).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('h-11 rounded-xl text-sm font-bold', tab === k ? 'bg-brand-700 text-white' : 'text-gray-600')}>
            {l}
          </button>
        ))}
      </div>

      {tab === 'count' &&
        (c.canEdit ? (
          <>
            {c.location === 'WAREHOUSE' && <div className="rounded-2xl bg-sky-50 border border-sky-100 text-sky-900 text-sm px-4 py-2.5 font-bold">🏬 جرد المخزن: العدّ بالكرتونة المقفولة</div>}
            <Scanner paused={!!sheet || busy || confirmApprove || !!askSize} onDetected={(d: Detection) => scan(d.code)} />
            <label className="flex items-center justify-between bg-white rounded-2xl border border-gray-100 px-4 h-14">
              <span>
                <b>{c.location === 'WAREHOUSE' ? 'كل مسحة = كرتونة واحدة (+1)' : 'كل مسحة = قطعة واحدة (+1)'}</b>
                <span className="block text-[11px] text-gray-500">بدون كتابة الكمية — امسح كل {c.location === 'WAREHOUSE' ? 'كرتونة' : 'قطعة'}</span>
              </span>
              <input type="checkbox" className="w-6 h-6 accent-brand-600" checked={quick} onChange={(e) => setQuick(e.target.checked)} />
            </label>
            {flash && (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold px-4 py-3 text-sm" data-count-flash>
                ✔ {flash}
              </div>
            )}
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                const v = manual;
                setManual('');
                scan(v);
              }}
              className="flex gap-2"
            >
              <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="⌨ أو اكتب الباركود" inputMode="numeric" dir="ltr" aria-label="باركود الجرد" className="flex-1 min-w-0 h-12 rounded-2xl border border-gray-200 bg-white px-4 num" />
              <button disabled={!manual.trim() || busy} className="h-12 px-5 rounded-2xl bg-brand-700 text-white font-extrabold disabled:opacity-40">
                إضافة
              </button>
            </form>
          </>
        ) : (
          <MCard>
            <div className="p-4 text-sm text-gray-600">{c.status === 'SUBMITTED' ? 'الجرد أُرسل للاعتماد — لا يمكن العدّ حتى يعيد صاحب المحل فتحه.' : 'هذا الجرد مغلق.'}</div>
          </MCard>
        ))}

      {tab === 'diffs' && (
        <MCard>
          {diffs.length === 0 ? (
            <div className="p-5 text-center text-sm text-gray-500">{s.counted ? '✔ لا توجد فروق في الأصناف المعدودة' : 'لم يتم عدّ أي صنف بعد'}</div>
          ) : (
            <ItemList rows={diffs} onOpen={c.canEdit ? setSheet : undefined} />
          )}
        </MCard>
      )}

      {tab === 'items' && <AllItems items={items} onOpen={c.canEdit ? setSheet : undefined} />}

      {/* الإجراءات */}
      {(c.canSubmit || c.canApprove) && (
        <div className="fixed bottom-16 inset-x-0 z-20 px-4 pb-2 pb-safe">
          <div className="max-w-xl mx-auto flex gap-2">
            {c.status === 'SUBMITTED' && c.canApprove && (
              <button onClick={() => action('reopen', 'أُعيد فتح الجرد للعدّ')} disabled={busy} className="h-14 px-4 rounded-2xl bg-white border-2 border-gray-300 font-bold shadow">
                إعادة فتح
              </button>
            )}
            {c.canApprove ? (
              <button onClick={() => setConfirmApprove(true)} disabled={busy || !s.counted} className="flex-1 h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold shadow-lg disabled:opacity-50">
                ✔ مراجعة واعتماد
              </button>
            ) : (
              c.canSubmit && (
                <button onClick={() => action('submit', 'تم إرسال الجرد لصاحب المحل للاعتماد')} disabled={busy} className="flex-1 h-14 rounded-2xl bg-sky-600 text-white text-lg font-extrabold shadow-lg disabled:opacity-50">
                  📨 إنهاء وإرسال للاعتماد
                </button>
              )
            )}
          </div>
        </div>
      )}

      {askSize && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={(e) => e.target === e.currentTarget && setAskSize(null)}>
          <div className="w-full max-w-xl mx-auto bg-white rounded-t-3xl shadow-2xl p-4 pb-safe space-y-2" role="dialog" aria-label="حجم الكرتونة">
            <h3 className="font-extrabold">«{askSize.productName}» — أنهي كرتونة؟</h3>
            {askSize.options.map((o) => (
              <button
                key={o.pieces}
                onClick={() => {
                  const a = askSize;
                  setAskSize(null);
                  scan(a.code, o.pieces);
                }}
                className="w-full h-14 rounded-2xl border-2 border-brand-600 text-brand-800 font-extrabold text-lg active:scale-[0.98]"
              >
                {o.name} {qty(o.pieces)} قطعة
              </button>
            ))}
            <button onClick={() => setAskSize(null)} className="w-full h-11 text-gray-500 font-bold">
              رجوع
            </button>
          </div>
        </div>
      )}

      {sheet && <QtySheet item={items.find((i) => i.id === sheet.id) ?? sheet} onClose={() => setSheet(null)} onSave={async (item, v) => (await saveQty(item, v)) && setSheet(null)} />}

      {confirmApprove && (
        <ApproveSheet
          c={c}
          diffs={diffs}
          busy={busy}
          onClose={() => setConfirmApprove(false)}
          onApprove={() => action('approve', '')}
          onCancel={async () => {
            if (!confirm('إلغاء هذا الجرد نهائيًا؟ لن يتغير المخزون.')) return;
            await action('cancel', 'تم إلغاء الجرد');
            nav('/m/count');
          }}
        />
      )}
    </div>
  );
}

function Mini({ label, v, tone }: { label: string; v: string; tone: 'green' | 'red' | 'amber' | 'gray' }) {
  const t = { green: 'bg-emerald-50 text-emerald-800', red: 'bg-red-50 text-red-700', amber: 'bg-amber-50 text-amber-800', gray: 'bg-gray-50 text-gray-600' }[tone];
  return (
    <div className={cx('rounded-xl py-2', t)}>
      <div className="text-lg font-extrabold num" dir="ltr">
        {v}
      </div>
      <div className="text-[10px] font-semibold">{label}</div>
    </div>
  );
}

function DiffBadge({ d }: { d: number | null }) {
  if (d == null) return <span className="text-gray-400 text-xs">لم يُعدّ</span>;
  if (Math.abs(d) < 0.0005) return <span className="text-gray-400 font-bold">✔ مطابق</span>;
  return (
    <span className={cx('font-extrabold num', d > 0 ? 'text-emerald-700' : 'text-red-600')} dir="ltr">
      {d > 0 ? '+' : ''}
      {qty(d)}
    </span>
  );
}

function ItemList({ rows, onOpen }: { rows: any[]; onOpen?: (i: any) => void }) {
  return (
    <div className="divide-y divide-gray-100">
      {rows.map((i) => (
        <button key={i.id} disabled={!onOpen} onClick={() => onOpen?.(i)} className="w-full flex items-center gap-3 px-4 py-2.5 text-start active:bg-gray-50 disabled:active:bg-transparent" data-count-item={i.productId}>
          <div className="min-w-0 flex-1">
            <div className="font-bold truncate text-sm">
              {i.product.name}
              {i.packSize ? <span className="text-[11px] text-brand-700"> · كرتونة {qty(i.packSize)}</span> : null}
            </div>
            <div className="text-[11px] text-gray-500">
              النظام <b className="num">{qty(i.systemQty)}</b>
              {i.actualQty != null && (
                <>
                  {' '}
                  · الفعلي <b className="num">{qty(i.actualQty)}</b>
                </>
              )}
              {i.countedByName ? ` · ${i.countedByName}` : ''}
              {i.diffValue !== undefined && Math.abs(i.diff ?? 0) > 0.0005 && (
                <>
                  {' · '}
                  <Amount v={i.diffValue} />
                </>
              )}
            </div>
          </div>
          <DiffBadge d={i.diff} />
        </button>
      ))}
    </div>
  );
}

function AllItems({ items, onOpen }: { items: any[]; onOpen?: (i: any) => void }) {
  const [f, setF] = useState<'left' | 'done' | 'all'>('left');
  const [q, setQ] = useState('');
  const rows = items.filter((i) => (f === 'all' ? true : f === 'left' ? i.actualQty == null : i.actualQty != null) && matches(q, i.product.name, i.product.sku));
  return (
    <>
      <div className="flex gap-2">
        {(
          [
            ['left', 'لم يُعدّ'],
            ['done', 'تم عدّه'],
            ['all', 'الكل'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} onClick={() => setF(k)} className={cx('h-9 px-4 rounded-full text-sm font-bold border', f === k ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200')}>
            {l}
          </button>
        ))}
      </div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 ابحث باسم المنتج" className="w-full h-11 rounded-2xl border border-gray-200 bg-white px-4" />
      <MCard>{rows.length ? <ItemList rows={rows.slice(0, 300)} onOpen={onOpen} /> : <div className="p-5 text-center text-sm text-gray-500">لا توجد أصناف</div>}</MCard>
    </>
  );
}

/** إدخال الكمية الفعلية: أزرار كبيرة + لوحة أرقام */
function QtySheet({ item, onClose, onSave }: { item: any; onClose: () => void; onSave: (item: any, v: number | null) => Promise<unknown> }) {
  const p = item.product;
  const [text, setText] = useState(item.actualQty != null ? String(item.actualQty) : '');
  const [saving, setSaving] = useState(false);
  const n = text === '' ? null : Number(text);
  const valid = n === null || (Number.isFinite(n) && n >= 0);
  // قبل العدّ: المقارنة مع الرصيد الحالي؛ بعده: مع الرصيد المثبّت لحظة العدّ
  const unit = item.packSize ? `كرتونة ${qty(item.packSize)}` : p.unitName;
  const base = item.actualQty != null || item.packSize ? item.systemQty : (p.shopQty ?? p.stockQty);
  const diff = n == null || !valid ? null : Math.round((n - base) * 1000) / 1000;
  const bump = (d: number) => setText((t) => String(Math.max(0, Math.round(((t === '' ? 0 : Number(t)) + d) * 1000) / 1000)));
  const key = (k: string) => setText((t) => (k === '⌫' ? t.slice(0, -1) : k === '.' ? (item.packSize || t.includes('.') ? t : (t || '0') + '.') : t === '0' ? k : t.length < 8 ? t + k : t));
  const save = async () => {
    if (!valid) return;
    setSaving(true);
    await onSave(item, n);
    setSaving(false);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-xl mx-auto bg-white rounded-t-3xl shadow-2xl max-h-[92vh] overflow-y-auto pb-safe" role="dialog" aria-label="كمية الجرد" data-count-sheet>
        <div className="w-12 h-1.5 rounded-full bg-gray-300 mx-auto mt-2.5" />
        <div className="p-4">
          <div className="flex gap-3 items-center">
            <ProductImage path={p.imagePath} color={p.categoryColor ?? undefined} className="w-14 h-14 rounded-xl shrink-0 bg-gray-50" iconSize={36} />
            <div className="min-w-0">
              <h3 className="font-extrabold leading-6">{p.name}</h3>
              <div className="text-[11px] text-gray-500 num" dir="ltr">
                {p.barcode ?? p.sku}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 mt-3">
            <div className="rounded-2xl bg-gray-50 p-3">
              <div className="text-xs text-gray-500">المسجل في النظام</div>
              <div className="text-2xl font-extrabold num">
                {qty(base)} <span className="text-xs">{unit}</span>
              </div>
            </div>
            <div className={cx('rounded-2xl p-3', diff == null ? 'bg-gray-50' : diff === 0 ? 'bg-emerald-50' : diff > 0 ? 'bg-sky-50' : 'bg-red-50')}>
              <div className="text-xs text-gray-500">الفرق</div>
              <div className={cx('text-2xl font-extrabold num', diff == null ? 'text-gray-400' : diff === 0 ? 'text-emerald-700' : diff > 0 ? 'text-sky-700' : 'text-red-600')} dir="ltr">
                {diff == null ? '—' : diff === 0 ? '✔ 0' : `${diff > 0 ? '+' : ''}${qty(diff)}`}
              </div>
            </div>
          </div>
          {item.countedByName && (
            <div className="text-[11px] text-gray-500 mt-1">
              آخر عدّ: {item.countedByName} · {fdt(item.countedAt)}
            </div>
          )}

          <div className="mt-3 text-sm font-bold">{item.packSize ? `عدد الكراتين المقفولة (${qty(item.packSize)} قطعة) في المخزن` : 'الكمية الفعلية على الرف'}</div>
          <div className="flex items-stretch gap-2 mt-1">
            <button onClick={() => bump(-1)} className="w-16 rounded-2xl bg-gray-100 text-3xl font-bold active:scale-95" aria-label="ناقص واحد">
              −
            </button>
            <div className={cx('flex-1 h-16 rounded-2xl border-2 flex items-center justify-center text-4xl font-extrabold num', valid ? 'border-brand-600' : 'border-red-500')} dir="ltr" data-count-value>
              {text === '' ? <span className="text-gray-300">؟</span> : text}
            </div>
            <button onClick={() => bump(1)} className="w-16 rounded-2xl bg-gray-100 text-3xl font-bold active:scale-95" aria-label="زائد واحد">
              +
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2 mt-2" dir="ltr">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '⌫'].map((k) => (
              <button key={k} onClick={() => key(k)} className="h-12 rounded-xl bg-gray-50 text-xl font-bold active:bg-gray-200">
                {k}
              </button>
            ))}
          </div>
          <div className="flex gap-2 mt-3">
            <button onClick={() => setText(String(base))} className="flex-1 h-12 rounded-xl border border-gray-200 text-sm font-bold">
              = مثل النظام
            </button>
            <button onClick={() => setText('')} className="h-12 px-4 rounded-xl border border-gray-200 text-sm font-bold text-gray-500">
              مسح
            </button>
          </div>
          <button onClick={save} disabled={saving || !valid || (n === null && item.actualQty == null)} className="mt-3 w-full h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold disabled:opacity-50 active:scale-[0.98]">
            {n === null ? 'إلغاء عدّ هذا الصنف' : '✔ حفظ الكمية'}
          </button>
          <button onClick={onClose} className="mt-2 w-full h-11 text-gray-500 font-bold">
            رجوع
          </button>
        </div>
      </div>
    </div>
  );
}

function ApproveSheet({ c, diffs, busy, onClose, onApprove, onCancel }: { c: any; diffs: any[]; busy: boolean; onClose: () => void; onApprove: () => void; onCancel: () => void }) {
  const s = c.summary;
  const notCounted = s.items - s.counted;
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-xl mx-auto bg-white rounded-t-3xl shadow-2xl max-h-[92vh] overflow-y-auto pb-safe" role="dialog" aria-label="اعتماد الجرد">
        <div className="w-12 h-1.5 rounded-full bg-gray-300 mx-auto mt-2.5" />
        <div className="p-4 space-y-3">
          <h3 className="text-lg font-extrabold">مراجعة واعتماد الجرد #{c.id}</h3>
          <ul className="text-sm space-y-1.5">
            <li>
              ✔ تم عدّ <b>{s.counted}</b> صنف{notCounted > 0 && <span className="text-amber-700"> — و{notCounted} لم تُعدّ ولن تتغير</span>}
            </li>
            <li>
              📦 <b>{s.withDiff}</b> صنف بها فرق: زيادة <b className="num text-emerald-700">+{qty(s.plus)}</b> · عجز <b className="num text-red-600">{qty(s.minus)}</b>
            </li>
            {s.diffValue !== undefined && (
              <li>
                💰 قيمة الفروق بالتكلفة: <b className={s.diffValue < 0 ? 'text-red-600' : 'text-emerald-700'}><Amount v={s.diffValue} plain /></b>
              </li>
            )}
          </ul>
          {diffs.length > 0 && (
            <div className="rounded-2xl border border-gray-100 max-h-56 overflow-y-auto">
              <ItemList rows={diffs} />
            </div>
          )}
          <p className="text-xs text-gray-600 bg-gray-50 rounded-xl p-2.5 leading-5">
            عند الاعتماد تُسجَّل حركة «جرد» لكل صنف به فرق ويتعدل رصيده، مع حفظ التفاصيل في سجل العمليات باسمك. المبيعات التي تمت أثناء الجرد محسوبة. لا يمكن التراجع.
          </p>
          <button onClick={onApprove} disabled={busy} className="w-full h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold disabled:opacity-50 active:scale-[0.98]" data-approve>
            ✔ اعتماد وتسوية المخزون
          </button>
          <div className="flex gap-2">
            <button onClick={onClose} className="flex-1 h-11 rounded-xl border border-gray-200 font-bold">
              رجوع
            </button>
            <button onClick={onCancel} disabled={busy} className="h-11 px-4 rounded-xl text-red-600 font-bold">
              إلغاء الجرد
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
