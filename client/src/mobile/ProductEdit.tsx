// إضافة / تعديل منتج من الموبايل: الباركود بالكاميرا، صورة من الكاميرا، الأسعار، الحدود الدنيا، والعبوات
import { FormEvent, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { get, post, put, uploadProductImage } from '../api';
import { useAuth } from '../auth';
import { cx, money, ProductImage, useFetch, useToast } from '../ui';
import { MCard, Skeleton } from './kit';
import Scanner from './scanner/Scanner';

interface PackRow {
  id?: number;
  name: string;
  pieces: string;
  sellPrice: string;
  barcode: string;
  supplierId: string;
}

/** تصغير صورة الكاميرا قبل الرفع (صور الموبايل 4–8 ميجا) → JPEG بعرض 1200 */
async function shrink(file: File): Promise<File> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) return file;
    return new File([blob], (file.name.replace(/\.\w+$/, '') || 'photo') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

export default function ProductEdit() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const { data: product } = useFetch<any>(isNew ? null : `/products/${id}`);
  if (!isNew && !product) return <Skeleton rows={5} />;
  return <Form product={isNew ? null : product} />;
}

function Form({ product }: { product: any | null }) {
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const { data: cats } = useFetch<any[]>('/categories');
  const { data: suppliers } = useFetch<any[]>(can('purchases.manage') ? '/suppliers' : null);
  const isNew = !product;
  const [f, setF] = useState({
    name: product?.name ?? '',
    barcode: product?.barcode ?? '',
    categoryId: product?.categoryId ? String(product.categoryId) : '',
    sellingPrice: product?.sellingPrice != null ? String(product.sellingPrice) : '',
    wholesalePrice: product?.wholesalePrice != null ? String(product.wholesalePrice) : '',
    purchasePrice: product?.purchasePrice != null ? String(product.purchasePrice) : '',
    minStock: product?.minStock ? String(product.minStock) : '',
    warehouseMinPacks: product?.warehouseMinPacks ? String(product.warehouseMinPacks) : '',
    openingQty: '',
    isActive: product?.isActive ?? true,
    imagePath: (product?.imagePath ?? null) as string | null,
  });
  const toRows = (ps: any[]): PackRow[] => ps.map((k) => ({ id: k.id, name: k.name, pieces: String(k.pieces), sellPrice: k.sellPrice != null ? String(k.sellPrice) : '', barcode: k.barcode ?? '', supplierId: k.supplierId ? String(k.supplierId) : '' }));
  const [packs, setPacks] = useState<PackRow[]>(() => toRows(product?.packages ?? []));
  const original = JSON.stringify(toRows(product?.packages ?? []));
  const [scanFor, setScanFor] = useState<null | 'product' | number>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const onPhoto = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    try {
      const r = await uploadProductImage(await shrink(file));
      setF((x) => ({ ...x, imagePath: r.fileName }));
    } catch (e) {
      toast.err(e);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onScanned = async (code: string) => {
    const target = scanFor;
    setScanFor(null);
    if (target === 'product') {
      // تأكد إن الباركود مش مستخدم لمنتج تاني
      try {
        const r = await get<any>(`/products/scan?code=${encodeURIComponent(code)}`);
        if (r.found && r.product?.id !== product?.id) return toast.err(`الباركود ${code} مستخدم لـ«${r.product.name}»`);
      } catch {
        /* نكمل */
      }
      setF((x) => ({ ...x, barcode: code }));
    } else if (typeof target === 'number') {
      setPacks((ps) => ps.map((k, i) => (i === target ? { ...k, barcode: code } : k)));
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (f.name.trim().length < 2) return toast.err('اكتب اسم المنتج');
    if (!(Number(f.sellingPrice) > 0)) return toast.err('اكتب سعر بيع القطعة');
    for (const k of packs) if (!(Number(k.pieces) >= 2) || Number(k.pieces) % 1) return toast.err(`عدد القطع في «${k.name || 'العبوة'}» لازم يكون رقم صحيح 2 أو أكثر`);
    setBusy(true);
    const body: any = {
      name: f.name.trim(),
      barcode: f.barcode.trim() || null,
      categoryId: f.categoryId ? Number(f.categoryId) : null,
      sellingPrice: Number(f.sellingPrice),
      wholesalePrice: f.wholesalePrice === '' ? null : Number(f.wholesalePrice),
      purchasePrice: f.purchasePrice === '' ? (product?.purchasePrice ?? 0) : Number(f.purchasePrice),
      minStock: Number(f.minStock || 0),
      warehouseMinPacks: Number(f.warehouseMinPacks || 0),
      isActive: f.isActive,
      imagePath: f.imagePath,
    };
    if (product) Object.assign(body, { sku: product.sku, unitId: product.unitId, notes: product.notes, expiryDate: product.expiryDate ? String(product.expiryDate).slice(0, 10) : null });
    if (isNew && Number(f.openingQty) > 0) body.openingQty = Number(f.openingQty);
    try {
      const pid = isNew ? (await post<{ id: number }>('/products', body)).id : (await put(`/products/${product.id}`, body), product.id);
      if (JSON.stringify(packs) !== original) {
        try {
          await put(`/products/${pid}/packages`, {
            packages: packs.map((k) => ({ id: k.id, name: k.name.trim() || 'كرتونة', pieces: Number(k.pieces), sellPrice: k.sellPrice === '' ? null : Number(k.sellPrice), barcode: k.barcode.trim() || null, supplierId: k.supplierId ? Number(k.supplierId) : null })),
          });
        } catch (er) {
          toast.err(`المنتج اتحفظ، لكن العبوات لا: ${(er as Error).message}`);
          return nav(`/m/product/${pid}/edit`, { replace: true });
        }
      }
      toast.ok(isNew ? 'تمت إضافة المنتج' : 'تم حفظ التعديلات');
      nav(`/m/product/${pid}`, { replace: true });
    } catch (er) {
      toast.err(er);
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full h-12 rounded-xl border border-gray-200 bg-white px-3 text-base';
  const piece = Number(f.sellingPrice) || 0;
  return (
    <form onSubmit={save} className="space-y-3 pb-6" data-product-form>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => nav(-1)} className="w-10 h-10 rounded-full bg-white border border-gray-200" aria-label="رجوع">
          →
        </button>
        <h1 className="text-lg font-extrabold">{isNew ? 'منتج جديد' : `تعديل: ${product.name}`}</h1>
      </div>

      <MCard>
        <div className="p-4 space-y-3">
          <div className="flex items-center gap-3">
            <ProductImage path={f.imagePath} color={cats?.find((c) => String(c.id) === f.categoryId)?.color} className="w-20 h-20 rounded-2xl bg-gray-50 shrink-0" iconSize={48} />
            <div className="flex flex-col gap-2">
              <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="h-11 px-4 rounded-xl border border-gray-300 font-bold disabled:opacity-50">
                {uploading ? 'جاري الرفع…' : f.imagePath ? '📷 تغيير الصورة' : '📷 صورة من الكاميرا'}
              </button>
              {f.imagePath && (
                <button type="button" onClick={() => setF({ ...f, imagePath: null })} className="text-xs text-red-600 font-bold text-start">
                  إزالة الصورة
                </button>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => onPhoto(e.target.files?.[0])} />
          </div>
          <label className="block text-sm font-semibold">
            اسم المنتج *
            <input className={field + ' mt-1'} value={f.name} onChange={set('name')} aria-label="اسم المنتج" />
          </label>
          <label className="block text-sm font-semibold">
            الباركود (القطعة)
            <div className="flex gap-2 mt-1">
              <input className={field + ' num'} dir="ltr" inputMode="numeric" value={f.barcode} onChange={set('barcode')} aria-label="الباركود" />
              <button type="button" onClick={() => setScanFor('product')} className="h-12 px-4 rounded-xl bg-brand-700 text-white font-bold shrink-0">
                📷
              </button>
            </div>
          </label>
          <label className="block text-sm font-semibold">
            التصنيف
            <select className={field + ' mt-1'} value={f.categoryId} onChange={set('categoryId')}>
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
              سعر بيع القطعة *
              <input className={field + ' mt-1 num'} inputMode="decimal" dir="ltr" value={f.sellingPrice} onChange={set('sellingPrice')} aria-label="سعر البيع" />
            </label>
            <label className="block text-sm font-semibold">
              🏷 سعر الجملة (اختياري)
              <input className={field + ' mt-1 num'} inputMode="decimal" dir="ltr" value={f.wholesalePrice} onChange={set('wholesalePrice')} placeholder="زي العادي" aria-label="سعر الجملة" />
            </label>
            {can('products.view_cost') && (
              <label className="block text-sm font-semibold">
                سعر شراء القطعة
                <input className={field + ' mt-1 num'} inputMode="decimal" dir="ltr" value={f.purchasePrice} onChange={set('purchasePrice')} />
              </label>
            )}
            <label className="block text-sm font-semibold">
              الحد الأدنى للمحل
              <input className={field + ' mt-1 num'} inputMode="decimal" dir="ltr" value={f.minStock} onChange={set('minStock')} placeholder="قطعة" />
            </label>
            <label className="block text-sm font-semibold">
              الحد الأدنى للمخزن
              <input className={field + ' mt-1 num'} inputMode="numeric" dir="ltr" value={f.warehouseMinPacks} onChange={set('warehouseMinPacks')} placeholder="كرتونة" />
            </label>
            {isNew && (
              <label className="block text-sm font-semibold col-span-2">
                الكمية الموجودة في المحل الآن
                <input className={field + ' mt-1 num'} inputMode="decimal" dir="ltr" value={f.openingQty} onChange={set('openingQty')} placeholder="قطعة — لا تُخصم من الخزنة" />
              </label>
            )}
          </div>
          {!isNew && (
            <label className="flex items-center justify-between h-12">
              <span className="font-bold">المنتج نشط ومتاح للبيع</span>
              <input type="checkbox" className="w-6 h-6 accent-brand-600" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />
            </label>
          )}
        </div>
      </MCard>

      <MCard
        title="العبوات (كرتونة / بلاتة / شوال)"
        action={
          <button type="button" onClick={() => setPacks([...packs, { name: 'كرتونة', pieces: '', sellPrice: '', barcode: '', supplierId: '' }])} className="h-9 px-3 rounded-lg border border-brand-600 text-brand-700 text-sm font-bold">
            + عبوة
          </button>
        }
      >
        <div className="px-4 pb-4 space-y-3">
          {packs.length === 0 && <p className="text-xs text-gray-500">بدون عبوات: المنتج يتباع ويتخزن بالقطعة فقط. أضف كرتونة عشان المخزن يشيلها وتقدر تبيعها كاملة.</p>}
          {packs.map((k, i) => {
            const up = (patch: Partial<PackRow>) => setPacks((ps) => ps.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <div key={i} className="rounded-2xl border border-gray-200 p-3 space-y-2" data-pack-row={i}>
                <div className="grid grid-cols-2 gap-2">
                  <input className={field} value={k.name} onChange={(e) => up({ name: e.target.value })} placeholder="الاسم" aria-label="اسم العبوة" />
                  <input className={field + ' num'} inputMode="numeric" dir="ltr" value={k.pieces} onChange={(e) => up({ pieces: e.target.value })} placeholder="عدد القطع" aria-label="عدد القطع" />
                  <input
                    className={field + ' num'}
                    inputMode="decimal"
                    dir="ltr"
                    value={k.sellPrice}
                    onChange={(e) => up({ sellPrice: e.target.value })}
                    placeholder={Number(k.pieces) > 0 && piece ? `تلقائي ${money(Number(k.pieces) * piece)}` : 'سعر العبوة'}
                    aria-label="سعر العبوة"
                  />
                  <select className={field} value={k.supplierId} onChange={(e) => up({ supplierId: e.target.value })} aria-label="المورد">
                    <option value="">أي مورد</option>
                    {suppliers?.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <input className={field + ' num'} dir="ltr" inputMode="numeric" value={k.barcode} onChange={(e) => up({ barcode: e.target.value })} placeholder="باركود الكرتونة (اختياري)" />
                  <button type="button" onClick={() => setScanFor(i)} className="h-12 px-4 rounded-xl bg-gray-800 text-white shrink-0">
                    📷
                  </button>
                  <button type="button" onClick={() => setPacks(packs.filter((_, j) => j !== i))} className="h-12 px-3 rounded-xl text-red-600 font-bold shrink-0" aria-label="حذف العبوة">
                    ✕
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </MCard>

      <button type="submit" disabled={busy || uploading} className={cx('w-full h-14 rounded-2xl bg-brand-700 text-white text-lg font-extrabold disabled:opacity-50 active:scale-[0.98]')}>
        ✔ حفظ
      </button>

      {scanFor !== null && <ScanSheet onClose={() => setScanFor(null)} onCode={onScanned} />}
    </form>
  );
}

function ScanSheet({ onClose, onCode }: { onClose: () => void; onCode: (c: string) => void }) {
  const [manual, setManual] = useState('');
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/50" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-xl mx-auto bg-white rounded-t-3xl p-4 pb-safe space-y-3" role="dialog" aria-label="مسح الباركود">
        <h3 className="font-extrabold">امسح الباركود</h3>
        <Scanner paused={false} onDetected={(d) => onCode(d.code)} />
        <div className="flex gap-2">
          <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="أو اكتبه" dir="ltr" inputMode="numeric" className="flex-1 h-12 rounded-xl border border-gray-200 px-3 num" />
          <button type="button" disabled={!manual.trim()} onClick={() => onCode(manual.trim())} className="h-12 px-4 rounded-xl bg-brand-700 text-white font-bold disabled:opacity-40">
            تم
          </button>
        </div>
        <button type="button" onClick={onClose} className="w-full h-11 text-gray-500 font-bold">
          إلغاء
        </button>
      </div>
    </div>
  );
}
