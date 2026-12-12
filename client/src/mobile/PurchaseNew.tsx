// تسجيل فاتورة مندوب من الموبايل: الأصناف بالقطعة أو بالكرتونة (الحجم حسب المورد)،
// وتوزيع كل صنف: كام كرتونة للمخزن والباقي قطع في المحل، والخصم، والدفع (كاش / جزء / آجل).
// المسودة تتحفظ على الموبايل لحد ما تتأكد، والإرسال آمن من التكرار (clientRef).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post, qs } from '../api';
import { cx, money, ProductImage, qty, useFetch, useToast } from '../ui';
import { FirstTip } from '../loc';
import { useAuth } from '../auth';
import { suggestSell } from '../pages/Purchases';
import { Amount, MCard } from './kit';
import Scanner from './scanner/Scanner';

interface Line {
  key: string;
  productId: number;
  name: string;
  imagePath: string | null;
  color: string | null;
  sellingPrice: number;
  packSize: number | null; // null = بالقطعة
  packName: string;
  quantity: number; // كراتين أو قطع
  unitCost: number; // سعر الكرتونة أو القطعة
  toWarehousePacks: number; // عدد اللي داخل المخزن (بوحدة whSize)
  whSize?: number; // يتشال في المخزن كـ: 1 = قطع فكة، أو عبوة فيها كام قطعة (الافتراضي حجم الكرتونة)
  newSell?: number | null; // سعر بيع جديد للقطعة (المالك بس)
  lastPieceCost: number | null;
  // من قراءة الصورة
  rawName?: string;
  issues?: string[];
  needsReview?: boolean; // أصفر لحد ما تفتحه وتحفظه
  suggestions?: { id: number; name: string; score: number }[];
}
interface Draft {
  ref: string;
  supplierId: number | null;
  invoiceNumber: string;
  lines: Line[];
  discount: string;
  pay: 'cash' | 'part' | 'credit';
  paid: string;
  methodId: number | null;
  scanId?: number | null;
  scanPages?: number;
  scanWarnings?: string[];
  scanTotals?: { linesSum: number; discount: number; total: number | null; ok: boolean | null } | null;
}

const KEY = 'nizem.purchaseDraft';

/** صورة الكاميرا → JPEG بعرض 2000 (يكفي لقراءة الخط ويقلل الحجم والتكلفة) → base64 */
async function toJpegB64(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}
const newDraft = (): Draft => ({ ref: `pur-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, supplierId: null, invoiceNumber: '', lines: [], discount: '', pay: 'cash', paid: '', methodId: null });
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const wsz = (l: Line) => l.whSize ?? l.packSize ?? 1;
const linePieces = (l: Line) => l.quantity * (l.packSize ?? 1);
const maxWh = (l: Line, size = wsz(l)) => Math.floor(linePieces(l) / size + 1e-9);
const shopOf = (l: Line) => Math.max(0, linePieces(l) - l.toWarehousePacks * wsz(l));
const whName = (l: Line) => (wsz(l) === 1 ? 'قطعة فكة' : wsz(l) === l.packSize ? l.packName : `عبوة ${wsz(l)}`);

function loadDraft(): Draft {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (d?.ref && Array.isArray(d.lines)) return d;
  } catch {
    /* */
  }
  return newDraft();
}

export default function PurchaseNew() {
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const owner = can('purchases.manage');
  const [d, setD] = useState<Draft>(loadDraft);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(d));
    } catch {
      /* */
    }
  }, [d]);
  const { data: suppliers, reload: reloadSup } = useFetch<any[]>(owner ? '/suppliers' : '/suppliers/names');
  const { data: methods } = useFetch<any[]>(owner ? '/payment-methods' : null);
  const { data: memory } = useFetch<Record<number, any>>(d.supplierId ? `/suppliers/${d.supplierId}/last-items` : null, [d.supplierId]);
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<Line | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newSup, setNewSup] = useState('');
  const [reading, setReading] = useState(false);
  const photoRef = useRef<HTMLInputElement>(null);

  /** صفحات الفاتورة → تصغير (2000 بكسل) → قراءة بالذكاء الاصطناعي → سطور جاهزة للمراجعة */
  const readPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setReading(true);
    try {
      const pages: string[] = [];
      for (const file of [...files].slice(0, 6)) pages.push(await toJpegB64(file));
      const r = await post<any>('/invoice-scans', { supplierId: d.supplierId ?? undefined, pages });
      const lines: Line[] = r.lines.map((x: any, i: number) => ({
        key: `scan-${r.scanId}-${i}`,
        productId: x.productId ?? 0,
        name: x.productName ?? x.rawName,
        imagePath: null,
        color: null,
        sellingPrice: x.sellingPrice ?? 0,
        packSize: x.kind === 'pack' ? x.packSize : null,
        packName: x.packName ?? 'كرتونة',
        quantity: x.quantity ?? 1,
        unitCost: owner ? x.unitPrice ?? 0 : 0,
        toWarehousePacks: x.kind === 'pack' && x.packSize ? Math.round(x.quantity ?? 0) : 0, // الكراتين للمخزن افتراضيًا
        whSize: x.kind === 'pack' && x.packSize ? x.packSize : 1,
        lastPieceCost: x.lastPieceCost ?? null,
        rawName: x.rawName,
        issues: x.issues,
        needsReview: x.status !== 'ok' || (x.kind === 'pack' && !x.packSize),
        suggestions: x.suggestions,
      }));
      if (!r.supplierId && r.supplierName) setNewSup(r.supplierName);
      setD((cur) => ({
        ...cur,
        supplierId: cur.supplierId ?? r.supplierId ?? null,
        invoiceNumber: cur.invoiceNumber || (r.invoiceNumber ?? ''),
        discount: r.totals?.discount ? String(r.totals.discount) : cur.discount,
        lines: [...cur.lines.filter((l) => !l.key.startsWith('scan-')), ...lines],
        scanId: r.scanId,
        scanPages: r.pages,
        scanWarnings: r.warnings,
        scanTotals: r.totals,
      }));
      toast.ok(`اتقرا ${r.lines.length} صنف في ${Math.round(r.ms / 1000)} ثانية — ${r.summary.ok} جاهز، ${r.summary.check + r.summary.choose} محتاج مراجعة`);
    } catch (e) {
      toast.err(e);
    } finally {
      setReading(false);
      if (photoRef.current) photoRef.current.value = '';
    }
  };

  useEffect(() => {
    if (methods && !d.methodId) setD((x) => ({ ...x, methodId: methods.find((m) => m.code === 'cash')?.id ?? methods[0]?.id ?? null }));
  }, [methods, d.methodId]);

  const gross = r2(d.lines.reduce((a, l) => a + l.quantity * l.unitCost, 0));
  const discount = Math.min(Number(d.discount) || 0, gross);
  const total = r2(gross - discount);
  const paid = d.pay === 'cash' ? total : d.pay === 'credit' ? 0 : Math.min(Number(d.paid) || 0, total);

  const addSupplier = async () => {
    try {
      const r = await post<{ id: number }>('/suppliers', { name: newSup.trim() });
      await reloadSup();
      setD({ ...d, supplierId: r.id });
      setNewSup('');
    } catch (e) {
      toast.err(e);
    }
  };

  /** صنف جديد: من ذاكرة المورد (آخر عبوة وسعر)، أو من باركود الكرتونة، أو بالقطعة بسعر الشراء الأخير */
  const startLine = (p: any, pkg?: { pieces: number; name: string } | null) => {
    const m = memory?.[p.id];
    const size = pkg?.pieces ?? m?.packSize ?? (p.packages?.find((k: any) => !k.supplierId || k.supplierId === d.supplierId)?.pieces ?? null);
    const name = pkg?.name ?? m?.packName ?? p.packages?.find((k: any) => k.pieces === size)?.name ?? 'كرتونة';
    const pieceCost = m?.pieceCost ?? p.purchasePrice ?? 0;
    const unitCost = size ? (m?.packSize === size ? m.unitCost : r2(pieceCost * size)) : pieceCost;
    setEditing({
      key: `${p.id}-${Date.now()}`,
      productId: p.id,
      name: p.name,
      imagePath: p.imagePath ?? null,
      color: p.categoryColor ?? null,
      sellingPrice: p.sellingPrice,
      packSize: size,
      packName: name,
      quantity: 1,
      unitCost: owner ? unitCost || 0 : 0,
      toWarehousePacks: size && m?.toWarehouse !== 'none' ? 1 : 0,
      whSize: size ?? m?.whPackSize ?? 1,
      lastPieceCost: m?.pieceCost ?? p.purchasePrice ?? null,
    });
  };

  const saveLine = (l: Line) => {
    l = { ...l, needsReview: false };
    setD((x) => {
      const i = x.lines.findIndex((y) => y.key === l.key);
      return { ...x, lines: i >= 0 ? x.lines.map((y) => (y.key === l.key ? l : y)) : [...x.lines, l] };
    });
    setEditing(null);
  };

  const [pickFor, setPickFor] = useState<Line | null>(null);
  /** ربط سطر الصورة بمنتج: نجيب بياناته ونفتح السطر للمراجعة */
  const choose = async (l: Line, productId: number) => {
    try {
      const p = await get<any>(`/products/${productId}`);
      const pkgSize = l.packSize ?? (l.issues?.some((x) => x.includes('كام قطعة')) ? p.packages?.find((k: any) => !k.supplierId || k.supplierId === d.supplierId)?.pieces ?? null : null);
      const next: Line = { ...l, productId: p.id, name: p.name, imagePath: p.imagePath, color: p.categoryColor, sellingPrice: p.sellingPrice, packSize: pkgSize, toWarehousePacks: pkgSize ? Math.round(l.quantity) : 0, whSize: pkgSize ?? 1, lastPieceCost: p.purchasePrice ?? null, needsReview: true };
      setD((x) => ({ ...x, lines: x.lines.map((y) => (y.key === l.key ? next : y)) }));
      setPickFor(null);
      setEditing(next);
    } catch (e) {
      toast.err(e);
    }
  };

  const allTo = (where: 'wh' | 'shop' | 'oneShop') =>
    setD((x) => ({ ...x, lines: x.lines.map((l) => (!l.productId ? l : { ...l, toWarehousePacks: where === 'wh' ? maxWh(l) : where === 'shop' ? 0 : Math.max(0, maxWh(l) - 1) })) }));

  const submit = async () => {
    setBusy(true);
    try {
      const r = await post<any>('/purchases', {
        clientRef: d.ref,
        scanId: d.scanId ?? undefined,
        supplierId: d.supplierId,
        invoiceNumber: d.invoiceNumber.trim() || null,
        items: d.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitCost: owner ? l.unitCost : 0, packSize: l.packSize ?? undefined, packName: l.packSize ? l.packName : undefined, toWarehousePacks: l.toWarehousePacks, warehousePackSize: l.toWarehousePacks > 0 ? wsz(l) : undefined, sellingPrice: owner && l.newSell && l.newSell !== l.sellingPrice ? l.newSell : undefined, rawName: l.rawName })),
        discount: owner ? discount : 0,
        plannedPaid: owner ? paid : 0,
        paymentMethodId: owner && paid > 0 ? d.methodId : null,
        receive: owner,
      });
      localStorage.removeItem(KEY);
      toast.ok(r.duplicate ? 'الفاتورة متسجلة بالفعل' : owner ? `تم تسجيل الفاتورة ${r.internalNumber}` : 'اتبعتت للمالك — هيكتب الأسعار ويأكد');
      nav(owner ? `/m/purchase/${r.id}` : '/m/purchases', { replace: true });
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  const supplier = suppliers?.find((s) => s.id === d.supplierId);
  return (
    <div className="space-y-3 pb-28">
      <div className="flex items-center gap-2">
        <button onClick={() => nav('/m/purchases')} className="w-10 h-10 rounded-full bg-white border border-gray-200" aria-label="رجوع">
          →
        </button>
        <h1 className="text-lg font-extrabold flex-1">{owner ? 'فاتورة مندوب جديدة' : 'استلام بضاعة'}</h1>
        {d.lines.length > 0 && (
          <button onClick={() => window.confirm('مسح المسودة كلها؟') && setD(newDraft())} className="text-sm text-red-600 font-bold">
            مسح
          </button>
        )}
      </div>

      <FirstTip id="purchase.mobile">اكتب الصنف زي ما المندوب كاتبه (قطعة أو كرتونة). <b className="text-blue-800">🏬 للمخزن</b> = الكراتين اللي هتتشال مقفولة، والباقي يدخل <b className="text-green-800">🏪 المحل</b> قطع. مفيش حاجة بتتسجل قبل «تأكيد».</FirstTip>
      <MCard>
        <div className="p-4 space-y-3">
          <label className="block text-sm font-semibold">
            المورد / المندوب *
            <select className="mt-1 w-full h-12 rounded-xl border border-gray-200 bg-white px-3" value={d.supplierId ?? ''} onChange={(e) => setD({ ...d, supplierId: e.target.value ? Number(e.target.value) : null })} aria-label="المورد">
              <option value="">اختر المورد</option>
              {suppliers?.filter((s) => s.isActive !== false).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {!d.supplierId && can('suppliers.manage') && (
            <div className="flex gap-2">
              <input value={newSup} onChange={(e) => setNewSup(e.target.value)} placeholder="أو اكتب اسم مورد جديد" className="flex-1 h-11 rounded-xl border border-gray-200 px-3" />
              <button disabled={newSup.trim().length < 2} onClick={addSupplier} className="h-11 px-4 rounded-xl bg-gray-800 text-white font-bold disabled:opacity-40">
                إضافة
              </button>
            </div>
          )}
          <button onClick={() => photoRef.current?.click()} disabled={reading} className="w-full h-14 rounded-2xl bg-gradient-to-l from-sky-600 to-brand-700 text-white text-lg font-extrabold disabled:opacity-60 active:scale-[0.98]" data-read-photo>
            {reading ? '⏳ جاري قراءة الفاتورة…' : '📷 صوّر ورقة المندوب واقراها'}
          </button>
          <input ref={photoRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => readPhotos(e.target.files)} aria-label="صور الفاتورة" />
          <p className="text-[11px] text-gray-500 -mt-1">صفحة أو أكتر لنفس الفاتورة. الذكاء الاصطناعي يقرا، وانت تراجع كل سطر قبل التأكيد.</p>
          {d.scanId && (
            <a href={`/api/invoice-scans/${d.scanId}/page/0`} target="_blank" rel="noreferrer" className="block text-sm text-sky-700 font-bold">
              👁 الورقة الأصلية{d.scanPages && d.scanPages > 1 ? ` (${d.scanPages} صفحات)` : ''}
            </a>
          )}
          <label className="block text-sm font-semibold">
            رقم ورقة المندوب (اختياري)
            <input className="mt-1 w-full h-11 rounded-xl border border-gray-200 px-3 num" dir="ltr" value={d.invoiceNumber} onChange={(e) => setD({ ...d, invoiceNumber: e.target.value })} />
          </label>
        </div>
      </MCard>

      {d.scanWarnings && d.scanWarnings.length > 0 && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-sm p-3 space-y-1" data-scan-warnings>
          {d.scanWarnings.map((w, i) => (
            <div key={i}>⚠ {w}</div>
          ))}
        </div>
      )}
      {d.scanTotals?.ok && <div className="rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-900 text-xs p-2.5">✔ مجموع السطور مطابق لإجمالي الورقة ({money(d.scanTotals.total ?? 0)})</div>}
      <MCard
        title={`الأصناف (${d.lines.length})`}
        action={
          <button disabled={!d.supplierId} onClick={() => setPicking(true)} className="h-10 px-4 rounded-xl bg-brand-700 text-white font-bold disabled:opacity-40" data-add-line>
            + صنف
          </button>
        }
      >
        {!d.supplierId ? (
          <div className="px-4 pb-4 text-sm text-gray-500">اختر المورد الأول — عشان البرنامج يفتكر حجم الكرتونة وسعرها منه.</div>
        ) : d.lines.length === 0 ? (
          <div className="px-4 pb-4 text-sm text-gray-500">اضغط «+ صنف» وامسح الباركود أو ابحث بالاسم.</div>
        ) : (
          <>
            <div className="divide-y divide-gray-100">
              {d.lines.map((l) => {
                const pieces = l.packSize ? l.quantity * l.packSize : l.quantity;
                const pieceCost = l.packSize ? l.unitCost / l.packSize : l.unitCost;
                const loss = owner && pieceCost > (l.newSell || l.sellingPrice);
                const jump = owner && !!l.lastPieceCost && l.lastPieceCost > 0 && Math.abs(pieceCost - l.lastPieceCost) / l.lastPieceCost > 0.2;
                if (!l.productId)
                  return (
                    <div key={l.key} className="px-4 py-3 bg-amber-50" data-unmatched>
                      <div className="text-sm">
                        <b>«{l.rawName}»</b> <span className="text-[11px] text-gray-600">— {qty(l.quantity)} {l.packSize ? l.packName : 'قطعة'}{owner ? ` × ${money(l.unitCost)}` : ''}</span>
                      </div>
                      <div className="text-[11px] text-amber-800 font-bold">اختار المنتج اللي عندك:</div>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        {(l.suggestions ?? []).map((sg) => (
                          <button key={sg.id} onClick={() => choose(l, sg.id)} className="h-9 px-3 rounded-full bg-white border border-amber-300 text-xs font-bold" data-suggest={sg.id}>
                            {sg.name}
                          </button>
                        ))}
                        <button onClick={() => setPickFor(l)} className="h-9 px-3 rounded-full bg-gray-800 text-white text-xs font-bold">
                          🔍 بحث / منتج جديد
                        </button>
                        <button onClick={() => setD((x) => ({ ...x, lines: x.lines.filter((y) => y.key !== l.key) }))} className="h-9 px-3 rounded-full text-red-600 text-xs font-bold">
                          حذف
                        </button>
                      </div>
                    </div>
                  );
                return (
                  <button key={l.key} onClick={() => setEditing(l)} className={cx('w-full text-start px-4 py-2.5 active:bg-gray-50', l.needsReview && 'bg-amber-50 border-s-4 border-amber-400')} data-line={l.productId}>
                    <div className="flex justify-between gap-2 text-sm">
                      <b className="truncate">{l.name}</b>
                      <b className="shrink-0">
                        {owner && <Amount v={l.quantity * l.unitCost} />}
                      </b>
                    </div>
                    <div className="text-[11px] text-gray-500">
                      {l.packSize ? `${qty(l.quantity)} ${l.packName} (${qty(l.packSize)})${owner ? ` × ${money(l.unitCost)}` : ''} = ${qty(pieces)} قطعة` : `${qty(l.quantity)} قطعة${owner ? ` × ${money(l.unitCost)}` : ''}`}
                      {owner && l.newSell && l.newSell !== l.sellingPrice ? <span className="text-emerald-700 font-bold"> · 🏷 البيع {money(l.sellingPrice)} ← {money(l.newSell)}</span> : null}
                    </div>
                    <div className="text-[11px] font-bold">
                      {l.toWarehousePacks > 0 && <span className="text-sky-800">🏬 {qty(l.toWarehousePacks)} {whName(l)} </span>}
                      {shopOf(l) > 0 && <span className="text-brand-700">🏪 {qty(shopOf(l))} قطعة</span>}
                    </div>
                    {loss && <div className="text-[11px] text-red-600 font-bold">🔴 تكلفة القطعة {money(pieceCost)} أعلى من سعر البيع {money(l.sellingPrice)}</div>}
                    {!loss && jump && <div className="text-[11px] text-amber-700 font-bold">🟡 السعر اتغير {Math.round(((pieceCost - l.lastPieceCost!) / l.lastPieceCost!) * 100)}% عن آخر مرة ({money(l.lastPieceCost!)} للقطعة)</div>}
                    {l.needsReview && (l.issues ?? []).filter((x) => !x.includes('اتغير') && !x.includes('أعلى من سعر')).map((x, i) => <div key={i} className="text-[11px] text-amber-800">⚠ {x}</div>)}
                    {l.rawName && l.rawName !== l.name && <div className="text-[10px] text-gray-400">في الورقة: «{l.rawName}»</div>}
                    {l.packSize === null && l.issues?.some((x) => x.includes('كام قطعة')) && <div className="text-[11px] text-red-600 font-bold">حدد الكرتونة فيها كام قطعة</div>}
                  </button>
                );
              })}
            </div>
            {d.lines.length > 0 && (
              <div className="flex gap-2 overflow-x-auto no-scrollbar px-4 pb-3 pt-1">
                <button onClick={() => allTo('wh')} className="shrink-0 h-9 px-3 rounded-full border border-sky-300 text-sky-800 text-xs font-bold">
                  الكل للمخزن
                </button>
                <button onClick={() => allTo('shop')} className="shrink-0 h-9 px-3 rounded-full border border-brand-300 text-brand-800 text-xs font-bold">
                  الكل للمحل
                </button>
                <button onClick={() => allTo('oneShop')} className="shrink-0 h-9 px-3 rounded-full border border-gray-300 text-gray-700 text-xs font-bold">
                  كرتونة للمحل والباقي للمخزن
                </button>
              </div>
            )}
          </>
        )}
      </MCard>

      {owner && d.lines.length > 0 && (
        <MCard>
          <div className="p-4 space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-gray-600">مجموع الأصناف</span>
              <Amount v={gross} />
            </div>
            <label className="flex justify-between items-center text-sm gap-3">
              <span className="text-gray-600">خصم المورد</span>
              <input className="w-32 h-10 rounded-xl border border-gray-200 px-3 num text-end" dir="ltr" inputMode="decimal" value={d.discount} onChange={(e) => setD({ ...d, discount: e.target.value })} placeholder="0" />
            </label>
            <div className="flex justify-between text-lg font-extrabold">
              <span>الإجمالي</span>
              <Amount v={total} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['cash', 'كاش كله'],
                  ['part', 'جزء'],
                  ['credit', 'آجل'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} onClick={() => setD({ ...d, pay: k })} className={cx('h-11 rounded-xl border-2 font-bold', d.pay === k ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-gray-200')}>
                  {l}
                </button>
              ))}
            </div>
            {d.pay === 'part' && <input className="w-full h-12 rounded-xl border border-gray-200 px-3 num" dir="ltr" inputMode="decimal" value={d.paid} onChange={(e) => setD({ ...d, paid: e.target.value })} placeholder="المبلغ المدفوع دلوقتي" aria-label="المدفوع" />}
            {d.pay !== 'credit' && methods && methods.length > 1 && (
              <select className="w-full h-11 rounded-xl border border-gray-200 bg-white px-3" value={d.methodId ?? ''} onChange={(e) => setD({ ...d, methodId: Number(e.target.value) })}>
                {methods.map((m) => (
                  <option key={m.id} value={m.id}>
                    الدفع من: {m.name}
                  </option>
                ))}
              </select>
            )}
            <div className="text-xs text-gray-600">
              {paid > 0 && <>هيتخصم من الخزنة <b className="num">{money(paid)}</b>. </>}
              {total - paid > 0.004 && (
                <>
                  هيفضل للمورد <b className="num text-amber-700">{money(total - paid)}</b>.
                </>
              )}
            </div>
          </div>
        </MCard>
      )}

      {d.lines.length > 0 && d.supplierId && (
        <div className="fixed bottom-16 inset-x-0 z-20 px-4 pb-2 pb-safe">
          <div className="max-w-xl mx-auto">
            {d.lines.some((l) => !l.productId) && <div className="text-center text-xs font-bold text-amber-800 bg-amber-50 rounded-xl py-1.5 mb-1.5">اختار المنتج للسطور الصفرا الأول</div>}
            <button onClick={() => setConfirm(true)} disabled={(owner && d.pay === 'part' && !(Number(d.paid) > 0)) || d.lines.some((l) => !l.productId || l.quantity <= 0 || (owner && l.unitCost <= 0))} className="w-full h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold shadow-lg disabled:opacity-50" data-review>
              {owner ? <>مراجعة وتأكيد · <Amount v={total} plain /></> : '📤 مراجعة وإرسال للمالك'}
            </button>
          </div>
        </div>
      )}

      {pickFor && <PickProduct initial={pickFor.rawName} onClose={() => setPickFor(null)} onPick={(p) => choose(pickFor, p.id)} />}
      {picking && (
        <PickProduct
          onClose={() => setPicking(false)}
          onPick={(p, pkg) => {
            setPicking(false);
            startLine(p, pkg);
          }}
        />
      )}
      {editing && <LineSheet owner={owner} line={editing} supplierId={d.supplierId} onClose={() => setEditing(null)} onSave={saveLine} onDelete={() => (setD((x) => ({ ...x, lines: x.lines.filter((y) => y.key !== editing.key) })), setEditing(null))} isNew={!d.lines.some((y) => y.key === editing.key)} />}
      {confirm && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={(e) => e.target === e.currentTarget && setConfirm(false)}>
          <div className="w-full max-w-xl mx-auto bg-white rounded-t-3xl p-4 pb-safe space-y-3 max-h-[90vh] overflow-y-auto" role="dialog" aria-label="تأكيد الفاتورة">
            <h3 className="text-lg font-extrabold">{owner ? 'تأكيد فاتورة' : 'إرسال بضاعة'} {supplier?.name}</h3>
            <ul className="text-sm space-y-1">
              <li>🏬 للمخزن: {d.lines.filter((l) => l.toWarehousePacks > 0).map((l) => `${l.name} ${qty(l.toWarehousePacks)} ${whName(l)}`).join('، ') || 'لا شيء'}</li>
              <li>
                🏪 للمحل:{' '}
                {d.lines
                  .map((l) => [l.name, shopOf(l)] as const)
                  .filter(([, n]) => n > 0)
                  .map(([n, q]) => `${n} ${qty(q)} قطعة`)
                  .join('، ') || 'لا شيء'}
              </li>
              {owner && <li>
                💰 الإجمالي <b className="num">{money(total)}</b> — مدفوع <b className="num">{money(paid)}</b>
                {total - paid > 0.004 && (
                  <>
                    {' '}
                    — باقي للمورد <b className="num text-amber-700">{money(total - paid)}</b>
                  </>
                )}
              </li>}
            </ul>
            {!owner && <p className="text-sm text-violet-800 font-bold">البضاعة هتدخل المخزن والمحل بعد ما المالك يكتب الأسعار ويأكد.</p>}
            {owner && <p className="text-xs text-gray-500">بعد التأكيد: المخزون يزيد، ومتوسط التكلفة يتحدث، وحساب المورد والخزنة يتسجلوا. التصحيح بعد كده بمرتجع مشتريات.</p>}
            <button onClick={submit} disabled={busy} className="w-full h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold disabled:opacity-50" data-confirm>
              {owner ? '✔ تأكيد واستلام البضاعة' : '📤 إرسال للمالك'}
            </button>
            <button onClick={() => setConfirm(false)} className="w-full h-11 text-gray-500 font-bold">
              رجوع للتعديل
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** اختيار صنف: مسح الباركود (القطعة أو الكرتونة) أو البحث بالاسم */
function PickProduct({ onClose, onPick, initial }: { onClose: () => void; onPick: (p: any, pkg?: { pieces: number; name: string } | null) => void; initial?: string }) {
  const toast = useToast();
  const [q, setQ] = useState(initial ?? '');
  const [newPrice, setNewPrice] = useState('');
  const [creating, setCreating] = useState(false);
  const createNew = async () => {
    setCreating(true);
    try {
      const r = await post<{ id: number }>('/products', { name: q.trim(), sellingPrice: Number(newPrice), purchasePrice: 0 });
      onPick(await get<any>(`/products/${r.id}`));
    } catch (e) {
      toast.err(e);
    } finally {
      setCreating(false);
    }
  };
  const [deb, setDeb] = useState('');
  const [cam, setCam] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDeb(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data } = useFetch<any[]>(deb.length >= 2 ? `/products${qs({ q: deb, limit: 30 })}` : null);
  const byCode = async (code: string) => {
    try {
      const r = await get<any>(`/products/scan${qs({ code })}`);
      if (!r.found) return toast.err(`الباركود ${code} مش متسجل — سجّل المنتج من «المخزون ← + منتج» الأول`);
      onPick(r.product, r.package ? { pieces: r.package.pieces, name: r.package.name } : null);
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-xl mx-auto bg-white rounded-t-3xl p-4 pb-safe space-y-3 max-h-[92vh] overflow-y-auto" role="dialog" aria-label="اختيار صنف">
        <div className="flex gap-2">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 اسم المنتج" className="flex-1 h-12 rounded-xl border border-gray-200 px-3" aria-label="بحث المنتج" />
          <button onClick={() => setCam((v) => !v)} className={cx('h-12 px-4 rounded-xl font-bold', cam ? 'bg-gray-200' : 'bg-brand-700 text-white')}>
            📷
          </button>
        </div>
        {cam && <Scanner paused={false} onDetected={(dd) => byCode(dd.code)} />}
        <div className="divide-y divide-gray-100">
          {(data ?? []).map((p) => (
            <button key={p.id} onClick={() => onPick(p)} className="w-full flex items-center gap-3 py-2.5 text-start active:bg-gray-50" data-pick={p.id}>
              <ProductImage path={p.imagePath} color={p.categoryColor} className="w-11 h-11 rounded-xl shrink-0" iconSize={28} />
              <div className="min-w-0 flex-1">
                <div className="font-bold truncate">{p.name}</div>
                <div className="text-[11px] text-gray-500">
                  آخر شراء {money(p.purchasePrice ?? 0)} للقطعة{p.packages?.length ? ` · ${p.packages.map((k: any) => `${k.name} ${qty(k.pieces)}`).join('، ')}` : ''}
                </div>
              </div>
            </button>
          ))}
          {deb.length >= 2 && data?.length === 0 && <p className="text-sm text-gray-500 py-3">لا توجد منتجات بالاسم ده</p>}
        </div>
        {q.trim().length >= 2 && (
          <div className="rounded-2xl border border-dashed border-gray-300 p-3 space-y-2" data-quick-create>
            <div className="text-sm font-bold">➕ منتج جديد باسم «{q.trim()}»</div>
            <div className="flex gap-2">
              <input value={newPrice} onChange={(e) => setNewPrice(e.target.value)} inputMode="decimal" dir="ltr" placeholder="سعر بيع القطعة" className="flex-1 h-11 rounded-xl border border-gray-200 px-3 num" aria-label="سعر بيع المنتج الجديد" />
              <button disabled={creating || !(Number(newPrice) > 0)} onClick={createNew} className="h-11 px-4 rounded-xl bg-brand-700 text-white font-bold disabled:opacity-40">
                إضافة
              </button>
            </div>
            <p className="text-[11px] text-gray-500">تكلفته هتتحسب من الفاتورة دي. الصورة والباركود والعبوات من «المخزون» بعدين.</p>
          </div>
        )}
        <button onClick={onClose} className="w-full h-11 text-gray-500 font-bold">
          إلغاء
        </button>
      </div>
    </div>
  );
}

/** تعديل سطر: الوحدة (قطعة / كرتونة بحجم)، العدد، السعر، والتوزيع على المخزن والمحل */
function LineSheet({ owner, line, supplierId, onClose, onSave, onDelete, isNew }: { owner: boolean; line: Line; supplierId: number | null; onClose: () => void; onSave: (l: Line) => void; onDelete: () => void; isNew: boolean }) {
  const { data: p } = useFetch<any>(`/products/${line.productId}`);
  const [l, setL] = useState<Line>(line);
  const [price, setPrice] = useState(String(line.unitCost || ''));
  const [custom, setCustom] = useState('');
  const [sell, setSell] = useState(line.newSell ? String(line.newSell) : '');
  const [whCustom, setWhCustom] = useState('');
  const sizes = useMemo(() => {
    const s = new Map<number, string>();
    for (const k of p?.packages ?? []) if (!k.supplierId || k.supplierId === supplierId) s.set(k.pieces, k.name);
    if (l.packSize) s.set(l.packSize, l.packName);
    return [...s.entries()].sort((a, b) => a[0] - b[0]);
  }, [p, supplierId, l.packSize, l.packName]);
  const pieces = l.packSize ? l.quantity * l.packSize : l.quantity;
  const unitCost = Number(price) || 0;
  const setUnit = (size: number | null, name = 'كرتونة') => {
    const pc = l.packSize ? unitCost / l.packSize : unitCost; // نحافظ على تكلفة القطعة عند تغيير الوحدة
    const nx = { ...l, packSize: size, packName: name, whSize: size ?? wsz(l) };
    setL({ ...nx, toWarehousePacks: size ? maxWh(nx) : Math.min(l.toWarehousePacks, maxWh(nx)) });
    setPrice(pc ? String(r2(size ? pc * size : pc)) : '');
  };
  const step = (n: number) => {
    const q = Math.max(1, l.quantity + n);
    const nx = { ...l, quantity: q };
    setL({ ...nx, toWarehousePacks: l.toWarehousePacks === maxWh(l) ? maxWh(nx) : Math.min(l.toWarehousePacks, maxWh(nx)) });
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-xl mx-auto bg-white rounded-t-3xl p-4 pb-safe space-y-3 max-h-[92vh] overflow-y-auto" role="dialog" aria-label="سطر الفاتورة">
        <div className="flex items-center gap-3">
          <ProductImage path={l.imagePath} color={l.color ?? undefined} className="w-12 h-12 rounded-xl shrink-0" iconSize={30} />
          <h3 className="font-extrabold">{l.name}</h3>
        </div>
        <div>
          <div className="text-sm font-bold mb-1">المندوب كاتبها بـ</div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setUnit(null)} className={cx('h-11 px-4 rounded-xl border-2 font-bold', !l.packSize ? 'border-brand-600 bg-brand-50' : 'border-gray-200')}>
              قطعة
            </button>
            {sizes.map(([z, n]) => (
              <button key={z} onClick={() => setUnit(z, n)} className={cx('h-11 px-4 rounded-xl border-2 font-bold', l.packSize === z ? 'border-brand-600 bg-brand-50' : 'border-gray-200')} data-size={z}>
                {n} {qty(z)}
              </button>
            ))}
            <div className="flex gap-1">
              <input value={custom} onChange={(e) => setCustom(e.target.value)} inputMode="numeric" dir="ltr" placeholder="حجم تاني" className="w-24 h-11 rounded-xl border border-gray-200 px-2 num" aria-label="حجم كرتونة آخر" />
              <button disabled={!(Number(custom) >= 2) || Number(custom) % 1 !== 0} onClick={() => (setUnit(Number(custom)), setCustom(''))} className="h-11 px-3 rounded-xl bg-gray-800 text-white text-sm font-bold disabled:opacity-40">
                كرتونة
              </button>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-sm font-bold mb-1">العدد ({l.packSize ? 'كراتين' : 'قطع'})</div>
            <div className="flex items-stretch gap-1">
              <button onClick={() => step(-1)} className="w-12 h-12 rounded-xl bg-gray-100 text-2xl font-bold">
                −
              </button>
              <input className="flex-1 min-w-0 h-12 rounded-xl border-2 border-brand-600 text-center text-xl font-extrabold num" inputMode={l.packSize ? 'numeric' : 'decimal'} value={l.quantity} onChange={(e) => {
                const q = Math.max(0, Number(e.target.value) || 0);
                const nx = { ...l, quantity: q };
                setL({ ...nx, toWarehousePacks: l.toWarehousePacks === maxWh(l) ? maxWh(nx) : Math.min(l.toWarehousePacks, maxWh(nx)) });
              }} aria-label="العدد" />
              <button onClick={() => step(1)} className="w-12 h-12 rounded-xl bg-gray-100 text-2xl font-bold">
                +
              </button>
            </div>
          </div>
          {owner && <label className="block text-sm font-bold">
            سعر شراء {l.packSize ? 'الكرتونة' : 'القطعة'}
            <input className="mt-1 w-full h-12 rounded-xl border border-gray-200 px-3 num text-lg" dir="ltr" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="السعر" />
          </label>}
        </div>
        <div className="rounded-xl bg-gray-50 p-2.5 text-sm text-gray-700">
          = <b className="num text-base">{qty(pieces)}</b> قطعة
          {owner && unitCost > 0 && <> · القطعة بـ <b className="num">{money(l.packSize ? unitCost / l.packSize : unitCost)}</b> · الإجمالي <b className="num">{money(l.quantity * unitCost)}</b></>}
        </div>
        {owner && (() => {
          const pc = l.packSize ? unitCost / l.packSize : unitCost;
          const sug = suggestSell(pc, p ?? { sellingPrice: l.sellingPrice }, 1.25);
          const cur = Number(sell) > 0 ? Number(sell) : l.sellingPrice;
          return (
            <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-2.5 space-y-2" data-sell>
              <div className="flex items-center justify-between text-sm">
                <b className="text-emerald-900">💰 سعر بيع القطعة</b>
                <span className="text-gray-600">الحالي <b className="num">{money(l.sellingPrice)}</b></span>
              </div>
              <div className="flex gap-2">
                <input value={sell} onChange={(e) => setSell(e.target.value)} inputMode="decimal" dir="ltr" placeholder={String(l.sellingPrice || '')} className="flex-1 h-11 rounded-xl border border-gray-200 bg-white px-3 num" aria-label="سعر البيع الجديد" />
                {sug != null && sug !== cur && (
                  <button onClick={() => setSell(String(sug))} className="h-11 px-3 rounded-xl bg-emerald-600 text-white text-sm font-bold" data-use-suggestion>
                    المقترح {money(sug)} ✓
                  </button>
                )}
              </div>
              {pc > 0 && cur > 0 && <div className={cx('text-xs font-bold', cur > pc ? 'text-emerald-800' : 'text-red-600')}>مكسب القطعة {money(cur - pc)} ({Math.round(((cur - pc) / pc) * 100)}%)</div>}
            </div>
          );
        })()}
        <div className="rounded-xl bg-blue-50 border border-blue-100 p-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-blue-900">🏬 للمخزن</span>
            <button onClick={() => setL({ ...l, toWarehousePacks: Math.max(0, l.toWarehousePacks - 1) })} className="w-11 h-11 rounded-xl bg-white text-xl font-bold">
              −
            </button>
            <span className="w-10 text-center text-xl font-extrabold num" data-wh>
              {l.toWarehousePacks}
            </span>
            <button onClick={() => setL({ ...l, toWarehousePacks: Math.min(maxWh(l), l.toWarehousePacks + 1) })} className="w-11 h-11 rounded-xl bg-white text-xl font-bold">
              +
            </button>
            <span className="text-sm font-bold">{whName(l)}</span>
          </div>
          <div className="text-xs text-blue-900">يتشال في المخزن كـ:</div>
          <div className="flex flex-wrap gap-1.5">
            {[...new Map<number, string>([...(l.packSize ? [[l.packSize, l.packName] as [number, string]] : []), ...sizes, [1, 'قطع فكة'] as [number, string]]).entries()].map(([z, n]) => (
              <button key={z} onClick={() => { const nx = { ...l, whSize: z }; setL({ ...nx, toWarehousePacks: Math.min(l.toWarehousePacks || maxWh(nx), maxWh(nx)) }); }} className={cx('h-9 px-3 rounded-full border-2 text-xs font-bold', wsz(l) === z ? 'border-blue-600 bg-white text-blue-800' : 'border-blue-100 text-gray-600')} data-wh-size={z}>
                {z === 1 ? 'قطع فكة' : `${n} ${qty(z)}`}
              </button>
            ))}
            <input value={whCustom} onChange={(e) => setWhCustom(e.target.value)} inputMode="numeric" dir="ltr" placeholder="عبوة كام؟" className="w-20 h-9 rounded-full border border-blue-200 px-2 num text-xs" aria-label="حجم عبوة المخزن" />
            <button disabled={!(Number(whCustom) >= 2) || Number(whCustom) % 1 !== 0} onClick={() => { const nx = { ...l, whSize: Number(whCustom) }; setL({ ...nx, toWarehousePacks: maxWh(nx) }); setWhCustom(''); }} className="h-9 px-3 rounded-full bg-blue-700 text-white text-xs font-bold disabled:opacity-40">
              تمام
            </button>
          </div>
          <div className="text-[11px] text-blue-800">مثال: جالك 12 قطعة وعاوز تشيلهم نص دستة ← اكتب 6 ← هيبقوا 2 عبوة في المخزن.</div>
        </div>
        <div className="rounded-xl bg-green-50 border border-green-100 p-2.5 text-sm font-bold text-green-900">🏪 للمحل: <span className="num text-lg">{qty(shopOf(l))}</span> قطعة</div>
        <button onClick={() => onSave({ ...l, unitCost: owner ? unitCost : 0, newSell: Number(sell) > 0 ? Number(sell) : null })} disabled={!(l.quantity > 0) || (owner && !(unitCost > 0)) || (sell !== '' && !(Number(sell) > 0)) || (!!l.packSize && l.quantity % 1 !== 0)} className="w-full h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold disabled:opacity-40" data-save-line>
          ✔ {isNew ? 'إضافة للفاتورة' : 'حفظ'}
        </button>
        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 h-11 text-gray-500 font-bold">
            رجوع
          </button>
          {!isNew && (
            <button onClick={onDelete} className="h-11 px-4 text-red-600 font-bold">
              حذف السطر
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
