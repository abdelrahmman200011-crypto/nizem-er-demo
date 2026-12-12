// ماسح الباركود: كاميرا + إدخال يدوي + قراءة من صورة. يعرض اسم المنتج وسعره وكميته،
// وإن لم يوجد: ربطه بمنتج موجود أو إضافة منتج جديد (لصاحب الصلاحية) أو إبلاغ صاحب المحل.
import { FormEvent, useEffect, useRef, useState } from 'react';
import { del, get, post, qs } from '../api';
import { useAuth } from '../auth';
import { CategoryBadge, cx, money, ProductImage, qty, useFetch, useToast } from '../ui';
import { detectInImage, Detection } from './scanner/engine';
import Scanner, { beep } from './scanner/Scanner';
import { MCard } from './kit';

interface ScanResult {
  found: boolean;
  code: string;
  matchedBy?: string;
  product?: any;
  checkDigitOk?: boolean | null;
  canLink?: boolean;
  canCreate?: boolean;
}

const FMT: Record<string, string> = { ean_13: 'EAN-13', ean_8: 'EAN-8', upc_a: 'UPC-A', upc_e: 'UPC-E', code_128: 'Code128', manual: 'يدوي', image: 'صورة' };

export default function Scan() {
  const toast = useToast();
  const [result, setResult] = useState<(ScanResult & { format: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState('');
  const [history, setHistory] = useState<{ code: string; name?: string; at: number }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef<string | null>(null);

  const lookup = async (code: string, format: string) => {
    code = code.trim();
    if (!code || inFlight.current === code) return; // منع طلبين لنفس الكود معًا
    inFlight.current = code;
    setBusy(true);
    try {
      const r = await get<ScanResult>(`/products/scan${qs({ code })}`);
      setResult({ ...r, format });
      setHistory((h) => [{ code: r.code, name: r.product?.name, at: Date.now() }, ...h.filter((x) => x.code !== r.code)].slice(0, 8));
    } catch (e) {
      toast.err(e);
    } finally {
      inFlight.current = null;
      setBusy(false);
    }
  };

  const onDetected = (d: Detection) => lookup(d.code, d.format);
  const next = () => setResult(null);

  const submitManual = (e: FormEvent) => {
    e.preventDefault();
    const c = manual.trim();
    if (!c) return;
    setManual('');
    (document.activeElement as HTMLElement)?.blur();
    lookup(c, 'manual');
  };

  const fromImage = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    try {
      const d = await detectInImage(f);
      if (!d) toast.err('لم يُعثر على باركود واضح في الصورة — صوّر الباركود عن قرب وبإضاءة جيدة');
      else {
        beep();
        await lookup(d.code, 'image');
      }
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="space-y-3">
      <Scanner paused={!!result || busy} onDetected={onDetected} />

      <form onSubmit={submitManual} className="flex gap-2">
        <input
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder="⌨ اكتب الباركود يدويًا"
          inputMode="numeric"
          autoComplete="off"
          autoCapitalize="off"
          dir="ltr"
          className="flex-1 min-w-0 h-12 rounded-2xl border border-gray-200 bg-white px-4 text-base num"
          aria-label="الباركود"
        />
        <button type="submit" disabled={!manual.trim() || busy} className="h-12 px-5 rounded-2xl bg-brand-700 text-white font-extrabold disabled:opacity-40 active:scale-95">
          بحث
        </button>
      </form>
      <button onClick={() => fileRef.current?.click()} className="w-full h-11 rounded-2xl border border-dashed border-gray-300 text-sm font-bold text-gray-600 active:bg-gray-50">
        🖼 قراءة الباركود من صورة
      </button>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => fromImage(e.target.files?.[0])} />

      {history.length > 0 && (
        <MCard title="آخر ما تم مسحه">
          <div className="divide-y divide-gray-100">
            {history.map((h) => (
              <button key={h.code} onClick={() => lookup(h.code, 'manual')} className="w-full flex justify-between items-center px-4 py-2.5 text-sm text-start active:bg-gray-50">
                <span className={cx('truncate', !h.name && 'text-red-600')}>{h.name ?? 'غير مسجل'}</span>
                <span className="num text-gray-500 text-xs" dir="ltr">{h.code}</span>
              </button>
            ))}
          </div>
        </MCard>
      )}

      {result && <ResultSheet r={result} onClose={next} onChanged={(code) => lookup(code, result.format)} />}
    </div>
  );
}

// ───────── نتيجة المسح ─────────
function ResultSheet({ r, onClose, onChanged }: { r: ScanResult & { format: string }; onClose: () => void; onChanged: (code: string) => void }) {
  const [mode, setMode] = useState<'view' | 'link' | 'create'>('view');
  useEffect(() => setMode('view'), [r]); // نتيجة جديدة (حتى لنفس الكود بعد الربط أو الإضافة) → عرضها
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-xl mx-auto bg-white rounded-t-3xl shadow-2xl max-h-[88vh] overflow-y-auto pb-safe" role="dialog" aria-label="نتيجة المسح">
        <div className="w-12 h-1.5 rounded-full bg-gray-300 mx-auto mt-2.5" />
        <div className="p-4">
          {mode === 'view' && (r.found ? <Found r={r} onChanged={onChanged} /> : <NotFound r={r} setMode={setMode} />)}
          {mode === 'link' && <LinkToProduct code={r.code} onBack={() => setMode('view')} onDone={() => onChanged(r.code)} />}
          {mode === 'create' && <CreateProduct code={r.code} onBack={() => setMode('view')} onDone={() => onChanged(r.code)} />}
          {mode === 'view' && (
            <button onClick={onClose} className="mt-4 w-full h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold active:scale-[0.98]" autoFocus>
              📷 مسح التالي
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function CodeLine({ code, format }: { code: string; format: string }) {
  return (
    <div className="text-xs text-gray-500 flex gap-2 items-center">
      <span className="num font-bold text-gray-700" dir="ltr">{code}</span>
      <span className="rounded bg-gray-100 px-1.5 py-0.5">{FMT[format] ?? format}</span>
    </div>
  );
}

function Found({ r, onChanged }: { r: ScanResult & { format: string }; onChanged: (code: string) => void }) {
  const p = r.product;
  const toast = useToast();
  const out = p.stockQty <= 0;
  const unlink = async (code: string) => {
    if (!confirm(`فك ربط الباركود ${code} من «${p.name}»؟`)) return;
    try {
      await del(`/products/${p.id}/barcodes/${encodeURIComponent(code)}`);
      toast.ok('تم فك الربط');
      onChanged(r.code);
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <div data-scan-result="found">
      <div className="flex gap-3">
        <ProductImage path={p.imagePath} color={p.categoryColor} className="w-20 h-20 rounded-2xl shrink-0 bg-gray-50" iconSize={52} />
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-extrabold leading-6">{p.name}</h3>
          <div className="mt-1">
            <CategoryBadge name={p.categoryName} color={p.categoryColor} />
          </div>
          <div className="mt-1">
            <CodeLine code={r.code} format={r.format} />
          </div>
        </div>
      </div>
      {!p.isActive && <div className="mt-3 rounded-xl bg-red-50 text-red-700 text-sm font-bold p-2.5">⛔ هذا المنتج موقوف ولا يمكن بيعه</div>}
      <div className="grid grid-cols-2 gap-3 mt-4">
        <div className="rounded-2xl bg-brand-50 p-3">
          <div className="text-xs text-brand-800 font-semibold">سعر البيع</div>
          <div className="text-2xl font-extrabold text-brand-900 num">
            {money(p.sellingPrice)} <span className="text-xs">ج.م</span>
          </div>
        </div>
        <div className={cx('rounded-2xl p-3', out ? 'bg-red-50' : p.lowStock ? 'bg-amber-50' : 'bg-gray-50')}>
          <div className="text-xs text-gray-600 font-semibold">الكمية المتاحة</div>
          <div className={cx('text-2xl font-extrabold num', out ? 'text-red-600' : p.lowStock ? 'text-amber-700' : 'text-gray-900')}>
            {qty(p.stockQty)} <span className="text-xs font-bold">{p.unitName}</span>
          </div>
          {p.minStock > 0 && <div className="text-[11px] text-gray-500">الحد الأدنى {qty(p.minStock)}</div>}
        </div>
      </div>
      {p.purchasePrice !== undefined && (
        <div className="mt-2 text-xs text-gray-500">
          متوسط التكلفة <b className="num">{money(p.avgCost)}</b> · هامش <b className="num">{p.sellingPrice > 0 ? (((p.sellingPrice - p.avgCost) / p.sellingPrice) * 100).toFixed(1) : 0}%</b>
        </div>
      )}
      {(p.barcode || p.extraBarcodes?.length > 0) && (
        <div className="mt-3 text-xs text-gray-600">
          <div className="font-bold mb-1">باركودات المنتج</div>
          <div className="flex flex-wrap gap-1.5">
            {p.barcode && <span className="rounded-full bg-gray-100 px-2.5 py-1 num" dir="ltr">{p.barcode}</span>}
            {p.extraBarcodes?.map((c: string) => (
              <span key={c} className="rounded-full bg-gray-100 px-2.5 py-1 num inline-flex items-center gap-1" dir="ltr">
                {c}
                {r.canLink && (
                  <button onClick={() => unlink(c)} className="text-red-500 font-bold px-1" aria-label={`فك ربط ${c}`}>
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function NotFound({ r, setMode }: { r: ScanResult & { format: string }; setMode: (m: 'link' | 'create') => void }) {
  const toast = useToast();
  const [reported, setReported] = useState(false);
  const report = async () => {
    try {
      await post('/products/scan/report', { code: r.code });
      setReported(true);
      toast.ok('تم إبلاغ صاحب المحل');
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <div data-scan-result="not-found">
      <div className="text-center">
        <div className="text-5xl">🔍</div>
        <h3 className="text-lg font-extrabold mt-1">الباركود غير مسجل</h3>
        <div className="flex justify-center mt-1">
          <CodeLine code={r.code} format={r.format} />
        </div>
        {r.checkDigitOk === false && <p className="mt-2 text-sm text-amber-700 bg-amber-50 rounded-xl p-2">⚠ رقم التحقق لا يطابق — ربما كُتب أو قُرئ خطأ. راجعه قبل الربط.</p>}
      </div>
      {r.canLink ? (
        <div className="grid gap-2 mt-4">
          <button onClick={() => setMode('link')} className="h-14 rounded-2xl border-2 border-brand-600 text-brand-800 font-extrabold active:scale-[0.98]">
            🔗 ربطه بمنتج موجود
          </button>
          <button onClick={() => setMode('create')} className="h-14 rounded-2xl border-2 border-gray-300 text-gray-800 font-extrabold active:scale-[0.98]">
            ➕ إضافة منتج جديد بهذا الباركود
          </button>
        </div>
      ) : (
        <div className="mt-4 text-center text-sm text-gray-600">
          <p>إضافة المنتجات أو ربط الباركود يحتاج صلاحية «إضافة وتعديل المنتجات».</p>
          <button onClick={report} disabled={reported} className="mt-3 w-full h-12 rounded-2xl bg-amber-500 text-white font-extrabold disabled:opacity-50 active:scale-[0.98]">
            {reported ? '✔ تم الإبلاغ' : '📣 إبلاغ صاحب المحل'}
          </button>
        </div>
      )}
    </div>
  );
}

function LinkToProduct({ code, onBack, onDone }: { code: string; onBack: () => void; onDone: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, loading } = useFetch<any[]>(debounced.length >= 2 ? `/products${qs({ q: debounced, limit: 30 })}` : null);
  const [busy, setBusy] = useState(false);
  const link = async (p: any) => {
    if (!confirm(`ربط الباركود ${code} بالمنتج «${p.name}»؟`)) return;
    setBusy(true);
    try {
      const r = await post<{ primary: boolean }>(`/products/${p.id}/barcodes`, { code });
      toast.ok(r.primary ? 'تم الربط كباركود أساسي للمنتج' : 'تم الربط كباركود إضافي للمنتج');
      onDone();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-scan-mode="link">
      <div className="flex items-center gap-2 mb-3">
        <button onClick={onBack} className="w-10 h-10 rounded-full bg-gray-100 text-lg" aria-label="رجوع">→</button>
        <div>
          <h3 className="font-extrabold">ربط بمنتج موجود</h3>
          <CodeLine code={code} format="" />
        </div>
      </div>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 ابحث باسم المنتج أو الكود" className="w-full h-12 rounded-2xl border border-gray-200 px-4 text-base" />
      <div className="mt-2 divide-y divide-gray-100 max-h-[45vh] overflow-y-auto">
        {debounced.length < 2 ? (
          <p className="text-sm text-gray-500 p-3">اكتب حرفين على الأقل</p>
        ) : loading && !data ? (
          <p className="text-sm text-gray-500 p-3">جاري البحث…</p>
        ) : data?.length === 0 ? (
          <p className="text-sm text-gray-500 p-3">لا توجد منتجات مطابقة</p>
        ) : (
          data?.map((p) => (
            <button key={p.id} disabled={busy} onClick={() => link(p)} className="w-full flex items-center gap-3 py-2.5 text-start active:bg-gray-50">
              <ProductImage path={p.imagePath} color={p.categoryColor} className="w-11 h-11 rounded-xl shrink-0" iconSize={30} />
              <div className="min-w-0 flex-1">
                <div className="font-bold truncate">{p.name}</div>
                <div className="text-[11px] text-gray-500 num">
                  {p.sku} {p.barcode ? `· ${p.barcode}` : '· بدون باركود'}
                </div>
              </div>
              <span className="text-sm font-bold num">{money(p.sellingPrice)}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function CreateProduct({ code, onBack, onDone }: { code: string; onBack: () => void; onDone: () => void }) {
  const toast = useToast();
  const { can } = useAuth();
  const { data: cats } = useFetch<any[]>('/categories');
  const [f, setF] = useState({ name: '', categoryId: '', sellingPrice: '', purchasePrice: '', minStock: '', openingQty: '' });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (f.name.trim().length < 2) return toast.err('اكتب اسم المنتج');
    if (!(Number(f.sellingPrice) > 0)) return toast.err('اكتب سعر البيع');
    setBusy(true);
    try {
      await post('/products', {
        name: f.name.trim(),
        barcode: code,
        categoryId: f.categoryId ? Number(f.categoryId) : null,
        sellingPrice: Number(f.sellingPrice),
        purchasePrice: Number(f.purchasePrice || 0),
        minStock: Number(f.minStock || 0),
        openingQty: Number(f.openingQty || 0),
      });
      toast.ok('تمت إضافة المنتج');
      onDone();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };
  const field = 'w-full h-12 rounded-xl border border-gray-200 px-3 text-base';
  return (
    <form onSubmit={save} data-scan-mode="create">
      <div className="flex items-center gap-2 mb-3">
        <button type="button" onClick={onBack} className="w-10 h-10 rounded-full bg-gray-100 text-lg" aria-label="رجوع">→</button>
        <div>
          <h3 className="font-extrabold">منتج جديد</h3>
          <CodeLine code={code} format="" />
        </div>
      </div>
      <div className="space-y-3">
        <label className="block text-sm font-semibold">
          اسم المنتج *
          <input autoFocus className={field + ' mt-1'} value={f.name} onChange={set('name')} />
        </label>
        <label className="block text-sm font-semibold">
          التصنيف
          <select className={field + ' mt-1 bg-white'} value={f.categoryId} onChange={set('categoryId')}>
            <option value="">بدون تصنيف</option>
            {cats?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-semibold">
            سعر البيع *
            <input className={field + ' mt-1 num'} inputMode="decimal" value={f.sellingPrice} onChange={set('sellingPrice')} dir="ltr" />
          </label>
          {can('products.view_cost') && (
            <label className="block text-sm font-semibold">
              سعر الشراء
              <input className={field + ' mt-1 num'} inputMode="decimal" value={f.purchasePrice} onChange={set('purchasePrice')} dir="ltr" />
            </label>
          )}
          <label className="block text-sm font-semibold">
            الحد الأدنى
            <input className={field + ' mt-1 num'} inputMode="decimal" value={f.minStock} onChange={set('minStock')} dir="ltr" />
          </label>
          <label className="block text-sm font-semibold">
            الكمية الموجودة الآن
            <input className={field + ' mt-1 num'} inputMode="decimal" value={f.openingQty} onChange={set('openingQty')} dir="ltr" />
          </label>
        </div>
        <p className="text-[11px] text-gray-500">الكمية الموجودة تُسجَّل كرصيد افتتاحي (لا تُخصم من الخزنة). يمكن إضافة الصورة وباقي التفاصيل من برنامج المحل.</p>
        <button type="submit" disabled={busy} className="w-full h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold disabled:opacity-50 active:scale-[0.98]">
          ✔ حفظ المنتج
        </button>
      </div>
    </form>
  );
}
