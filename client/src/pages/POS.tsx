import { memo, useCallback, useEffect, useMemo, useRef, useState, KeyboardEvent, CSSProperties } from 'react';
import { get, post, uid, ApiError, qs } from '../api';
import { packsText } from '../loc';
import { useAuth } from '../auth';
import { Badge, Button, CategoryBadge, Check, cx, ErrorBox, Field, Input, Modal, Money, money, ProductImage, qty, Select, shade, useFetch, usePrompt, useToast } from '../ui';
import { printReceipt } from '../receipt';
import { openWhatsApp, saleText } from '../whatsapp';
import { Kbd, PRIORITY, useShortcuts } from '../shortcuts';
import { NumPad, NumPadRequest, cashQuick } from '../NumPad';
import ShortcutsHelp from '../ShortcutsHelp';
import { matches } from '../search';

interface Pack {
  id: number;
  name: string;
  pieces: number;
  price: number;
}
interface Line {
  key: string; // المنتج + العبوة + المكان (نفس المنتج ممكن يتباع قطعة وكرتونة في نفس الفاتورة)
  productId: number;
  name: string;
  unitName: string;
  quantity: number; // قطع، أو عدد كراتين لو packageId
  unitPrice: number; // سعر القطعة أو سعر الكرتونة
  listPrice: number;
  discount: number;
  stockQty: number; // رصيد المحل بالقطعة
  packageId: number | null;
  packName: string | null;
  packSize: number | null;
  location: 'SHOP' | 'WAREHOUSE';
  packages: Pack[];
  warehouse: { packSize: number; packs: number }[];
  piecePrice: number;
  retailPiece?: number; // سعر القطعة العادي
  wsPrice?: number | null; // سعر الجملة للقطعة (لزباين الجملة)
}

const lineKey = (productId: number, packageId: number | null, location: string) => `${productId}|${packageId ?? ''}|${location}`;

/** سعر البند حسب نوع الزبون (جملة / عادي) — لو السعر اتعدل بإيد الكاشير نسيبه */
function reprice(l: Line, ws: boolean): Line {
  if (Math.abs(l.unitPrice - l.listPrice) > 0.004) return l;
  const retail = l.retailPiece ?? l.piecePrice;
  const useWs = ws && !!l.wsPrice && l.wsPrice > 0;
  const piece = useWs ? l.wsPrice! : retail;
  const list = l.packSize ? (useWs ? Math.round(l.packSize * piece * 100) / 100 : l.packages.find((k) => k.id === l.packageId)?.price ?? Math.round(l.packSize * retail * 100) / 100) : piece;
  if (Math.abs(list - l.listPrice) < 0.004 && Math.abs(piece - l.piecePrice) < 0.004) return l;
  return { ...l, unitPrice: list, listPrice: list, piecePrice: piece };
}

/** المتاح للبند: قطع في المحل، أو كراتين في المحل (قطع ÷ الحجم)، أو كراتين في المخزن */
function available(l: Line) {
  if (!l.packSize) return { n: l.stockQty, label: `${qty(l.stockQty)} ${l.unitName}` };
  if (l.location === 'WAREHOUSE') {
    const n = l.warehouse.find((w) => w.packSize === l.packSize)?.packs ?? 0;
    return { n, label: `${qty(n)} ${l.packName} في المخزن` };
  }
  const n = Math.floor(l.stockQty / l.packSize);
  return { n, label: `${qty(n)} ${l.packName} في المحل (${qty(l.stockQty)} قطعة)` };
}
interface Cart {
  ref: string;
  lines: Line[];
  customerId: number | null;
  discount: number;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const STORAGE = 'nizem.pos.cart';
const newCart = (): Cart => ({ ref: uid(), lines: [], customerId: null, discount: 0 });

function beep(ok = false) {
  try {
    const a = new AudioContext();
    const o = a.createOscillator();
    o.frequency.value = ok ? 880 : 220;
    o.connect(a.destination);
    o.start();
    o.stop(a.currentTime + (ok ? 0.06 : 0.25));
  } catch {
    /* بدون صوت */
  }
}

export default function POS() {
  const { can, settings, user } = useAuth();
  const toast = useToast();
  const prompt = usePrompt();
  const searchRef = useRef<HTMLInputElement>(null);

  const { data: products, reload: reloadProducts } = useFetch<any[]>('/products?status=active');
  const { data: categories } = useFetch<any[]>('/categories');
  const { data: methods } = useFetch<any[]>('/payment-methods');
  const { data: customers, reload: reloadCustomers } = useFetch<any[]>('/customers');

  const [cart, setCart] = useState<Cart>(() => {
    try {
      const c = JSON.parse(localStorage.getItem(STORAGE) || 'null');
      if (c?.ref && Array.isArray(c.lines))
        return {
          ...c,
          lines: c.lines.map((l: any) => ({ packageId: null, packName: null, packSize: null, location: 'SHOP', packages: [], warehouse: [], piecePrice: l.listPrice, ...l, key: l.key ?? lineKey(l.productId, l.packageId ?? null, l.location ?? 'SHOP') })),
        };
    } catch {
      /* ignore */
    }
    return newCart();
  });
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(cart));
    } catch {
      /* ignore */
    }
  }, [cart]);

  const [term, setTerm] = useState('');
  const [cat, setCat] = useState<number | null>(null);
  const [methodId, setMethodId] = useState<number | null>(null);
  const [received, setReceived] = useState('');
  const [credit, setCredit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<any>(null);
  const [newCust, setNewCust] = useState(false);

  useEffect(() => {
    if (methods && !methodId) setMethodId(methods.find((m) => m.code === 'cash')?.id ?? methods[0]?.id);
  }, [methods, methodId]);

  const focusSearch = () => setTimeout(() => searchRef.current?.focus(), 0);
  useEffect(() => {
    focusSearch();
  }, []);

  // ───── الحسابات ─────
  const gross = r2(cart.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0));
  const lineDisc = r2(cart.lines.reduce((s, l) => s + l.discount, 0));
  const subtotal = r2(gross - lineDisc);
  const netBeforeTax = r2(subtotal - cart.discount);
  const taxRate = settings.tax_enabled === 'true' ? Number(settings.tax_rate) || 0 : 0;
  const tax = r2((netBeforeTax * taxRate) / 100);
  const total = r2(netBeforeTax + tax);
  const totalDiscount = r2(lineDisc + cart.discount);
  const discPct = gross > 0 ? (totalDiscount / gross) * 100 : 0;
  const discOver = !user!.isOwner && discPct > user!.discountLimitPercent + 0.001;
  const receivedNum = received === '' ? (credit ? 0 : total) : Number(received);
  const paid = credit ? Math.min(receivedNum, total) : Math.min(receivedNum, total);
  const change = !credit && receivedNum > total ? r2(receivedNum - total) : 0;
  const due = r2(total - paid);
  const customer = customers?.find((c) => c.id === cart.customerId);
  const wholesale = !!customer?.isWholesale;
  // زبون جملة: الأسعار تتحول لسعر الجملة لوحدها (والعكس)
  useEffect(() => {
    setCart((c) => {
      let changed = false;
      const lines = c.lines.map((l) => {
        const n = reprice(l, wholesale);
        if (n !== l) changed = true;
        return n;
      });
      return changed ? { ...c, lines } : c;
    });
  }, [wholesale, cart.lines]);

  // ───── السلة ─────
  const addProduct = useCallback(
    (p: any, q = 1, pack?: { id: number } | null) => {
      const packages: Pack[] = (p.packages ?? []).map((k: any) => ({ id: k.id, name: k.name, pieces: k.pieces, price: k.price }));
      const k = pack ? packages.find((x) => x.id === pack.id) : undefined;
      const shopQty = p.shopQty ?? p.stockQty;
      setCart((c) => {
        const key = lineKey(p.id, k?.id ?? null, 'SHOP');
        const i = c.lines.findIndex((l) => l.key === key);
        const lines = [...c.lines];
        if (i >= 0) lines[i] = { ...lines[i], quantity: r2(lines[i].quantity + q) };
        else
          lines.unshift({
            key,
            productId: p.id,
            name: p.name,
            unitName: p.unitName,
            quantity: q,
            unitPrice: k ? k.price : p.sellingPrice,
            listPrice: k ? k.price : p.sellingPrice,
            discount: 0,
            stockQty: shopQty,
            packageId: k?.id ?? null,
            packName: k?.name ?? null,
            packSize: k?.pieces ?? null,
            location: 'SHOP',
            packages,
            warehouse: p.warehouse ?? [],
            piecePrice: p.sellingPrice,
            retailPiece: p.sellingPrice,
            wsPrice: p.wholesalePrice ?? null,
          });
        return { ...c, lines };
      });
      if (shopQty <= 0 && p.warehousePacks > 0 && settings.auto_open_packs === 'true') toast.info('📦 «' + p.name + '» خلص من المحل — هيتفتح من المخزن لوحده وقت البيع');
      else if (shopQty <= 0 && p.warehousePacks > 0) toast.info(`🏬 «${p.name}» خلص من المحل — في المخزن ${packsText(p.warehouse, p.packages)}`);
      else if (shopQty <= 0) toast.info(`تنبيه: «${p.name}» خلص من المحل والمخزن`);
      beep(true);
    },
    [toast, settings.auto_open_packs],
  );
  const setLine = (key: string, patch: Partial<Line>) => setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const removeLine = (key: string) => setCart((c) => ({ ...c, lines: c.lines.filter((l) => l.key !== key) }));
  /** نقل كرتونة واحدة من المخزن للمحل من غير ما نسيب الكاشير */
  const moveOne = async (l: Line) => {
    const w = [...l.warehouse].filter((x) => x.packs > 0).sort((a, b) => a.packSize - b.packSize)[0];
    if (!w) return;
    try {
      const r = await post<any>('/stock/transfer', { productId: l.productId, packSize: w.packSize, packs: 1, to: 'SHOP', clientRef: uid() });
      const p = r.product;
      setCart((c) => ({ ...c, lines: c.lines.map((x) => (x.productId === l.productId ? { ...x, stockQty: p.shopQty, warehouse: p.warehouse ?? [] } : x)) }));
      toast.ok(`اتنقل كرتونة (${qty(w.packSize)} قطعة) للمحل — المحل دلوقتي ${qty(p.shopQty)}`);
      reloadProducts();
    } catch (e) {
      toast.err(e);
    }
  };

  /** تغيير وحدة البيع (قطعة / كرتونة) أو المكان (محل / مخزن) — لو نفس البند موجود يتجمعوا */
  const changeUnit = (l: Line, packageId: number | null, location: 'SHOP' | 'WAREHOUSE') => {
    const k = packageId ? l.packages.find((x) => x.id === packageId) : undefined;
    const loc = k ? location : 'SHOP';
    const key = lineKey(l.productId, k?.id ?? null, loc);
    if (key === l.key) return;
    setCart((c) => {
      const next: Line = { ...l, key, packageId: k?.id ?? null, packName: k?.name ?? null, packSize: k?.pieces ?? null, location: loc, unitPrice: k ? k.price : l.piecePrice, listPrice: k ? k.price : l.piecePrice, quantity: Math.max(1, Math.round(l.quantity)), discount: 0 };
      const other = c.lines.find((x) => x.key === key);
      const lines = other ? c.lines.filter((x) => x.key !== l.key).map((x) => (x.key === key ? { ...x, quantity: r2(x.quantity + next.quantity) } : x)) : c.lines.map((x) => (x.key === l.key ? next : x));
      return { ...c, lines };
    });
  };

  // ───── البحث والباركود ─────
  const filtered = useMemo(() => {
    const t = term.trim().toLowerCase();
    return (products ?? []).filter((p) => (!cat || p.categoryId === cat) && (!t || (p.barcode ?? '') === t || matches(t, p.name, p.sku, p.barcode)));
  }, [products, term, cat]);

  const onSearchKey = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const code = term.trim();
    if (!code) return;
    // دعم صيغة الكمية: 3*باركود
    const m = code.match(/^(\d+(?:\.\d+)?)\*(.+)$/);
    const q = m ? Number(m[1]) : 1;
    const c = m ? m[2] : code;
    const local = products?.find((p) => p.barcode === c || p.sku.toLowerCase() === c.toLowerCase());
    if (local) {
      addProduct(local, q);
      setTerm('');
      return;
    }
    const byPack = products?.find((p) => (p.packages ?? []).some((k: any) => k.barcode === c));
    if (byPack) {
      addProduct(byPack, q, byPack.packages.find((k: any) => k.barcode === c));
      setTerm('');
      return;
    }
    if (filtered.length === 1) {
      addProduct(filtered[0], q);
      setTerm('');
      return;
    }
    try {
      const p = await get<any>(`/products/lookup${qs({ code: c })}`);
      addProduct(p, q, p.scannedPackage ?? null);
      setTerm('');
    } catch (er: any) {
      beep();
      toast.err(er.message);
      setTerm('');
    }
  };

  // إضافة من البطاقة مع وميض قصير يؤكد للكاشير أن الضغطة سُجِّلت
  const [flashId, setFlashId] = useState<number | null>(null);
  const flashTimer = useRef<number>();
  const onCardAdd = useCallback(
    (p: any) => {
      addProduct(p);
      setFlashId(p.id);
      window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setFlashId(null), 350);
      focusSearch();
    },
    [addProduct],
  );

  // ───── أزرار الشريط العلوي (كل اختصار له زر) ─────
  const [lastSale, setLastSale] = useState<any>(null);
  const [pad, setPad] = useState<NumPadRequest | null>(null);
  const [help, setHelp] = useState(false);
  const busyRef = useRef(false);

  const newSale = async () => {
    if (done) {
      setDone(null);
      focusSearch();
      return;
    }
    if (cart.lines.length) {
      const ok = await prompt({ title: 'بدء فاتورة جديدة؟', message: 'سيتم مسح الأصناف الموجودة في الفاتورة الحالية لأنها لم تُحفظ بعد.', confirmText: 'نعم، فاتورة جديدة', danger: true });
      if (ok === null) return;
    }
    setCart(newCart());
    setReceived('');
    setCredit(false);
    setErr('');
    setTerm('');
    focusSearch();
  };
  const printLast = () => {
    const s = done ?? lastSale;
    if (!s) return toast.info('لا توجد فاتورة محفوظة للطباعة بعد');
    printReceipt(s, settings);
  };
  const openPad = (req: NumPadRequest) => setPad(req);
  const tryCheckout = () => {
    if (!cart.lines.length) return toast.info('الفاتورة فارغة — أضف منتجًا أولًا');
    if (!busyRef.current) checkout();
  };

  // اختصارات الكاشير (Ctrl+N / Ctrl+F / Ctrl+Enter / Ctrl+P / Esc) — F2 و F9 تبقى للمتعودين عليها
  useShortcuts({
    'ctrl+n': () => void newSale(),
    'ctrl+f': () => {
      focusSearch();
      setTimeout(() => searchRef.current?.select(), 0);
    },
    'ctrl+enter': () => tryCheckout(),
    'ctrl+p': () => printLast(),
    escape: () => {
      if (term) {
        setTerm('');
        focusSearch();
        return;
      }
      if (document.activeElement !== searchRef.current) {
        focusSearch();
        return;
      }
      return false;
    },
    f2: () => {
      focusSearch();
    },
    f9: () => tryCheckout(),
  });
  // بعد حفظ الفاتورة: Ctrl+N فاتورة جديدة و Ctrl+P طباعتها
  useShortcuts(
    {
      'ctrl+n': () => {
        setDone(null);
        focusSearch();
      },
      'ctrl+p': () => done && printReceipt(done, settings),
    },
    { priority: PRIORITY.modal + 1, enabled: !!done },
  );

  // ───── إتمام البيع ─────
  const checkout = async (allowNegative = false) => {
    setErr('');
    if (!cart.lines.length) return setErr('الفاتورة فارغة');
    if (discOver) return setErr(`الخصم ${discPct.toFixed(1)}% يتجاوز الحد المسموح لك (${user!.discountLimitPercent}%)`);
    if (due > 0.004 && !cart.customerId) return setErr('اختر العميل للبيع الآجل أو الدفع الجزئي');
    if (!credit && receivedNum < total - 0.004) return setErr('المبلغ المستلم أقل من الإجمالي — فعّل «آجل / دفع جزئي» أو صحّح المبلغ');
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const body = {
        clientRef: cart.ref,
        customerId: cart.customerId,
        discount: cart.discount,
        allowNegative,
        items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount, packageId: l.packageId ?? undefined, location: l.location })),
        payments: paid > 0.004 ? [{ paymentMethodId: methodId, amount: paid }] : [],
      };
      const r = await post<any>('/sales', body);
      if (r.opened?.length) toast.info('📦 اتفتح من المخزن للمحل: ' + r.opened.map((o: any) => o.packs + ' ' + o.packName + ' ' + o.name).join('، '));
      const sale = await get(`/sales/${r.id}`);
      setDone({ ...sale, change });
      setLastSale({ ...sale, change });
      setCart(newCart());
      setReceived('');
      setCredit(false);
      reloadProducts();
      if (cart.customerId) reloadCustomers();
    } catch (e: any) {
      if (e instanceof ApiError && e.code === 'INSUFFICIENT_STOCK' && (can('inventory.negative') || settings.allow_negative_stock === 'true')) {
        const ok = await prompt({ title: 'الكمية غير كافية', message: <>{e.message}<br />هل تريد إتمام البيع رغم ذلك؟ (سيصبح الرصيد سالبًا ويُسجَّل باسمك)</>, confirmText: 'بيع رغم النقص', danger: true });
        if (ok !== null) return checkout(true);
      }
      setErr(e.message);
      beep();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const creditToggle = can('sales.credit') ? (
    <label className="ms-auto inline-flex items-center gap-2 text-sm font-semibold cursor-pointer select-none rounded-lg px-2 py-1.5 hover:bg-gray-100 whitespace-nowrap">
      <input type="checkbox" className="w-5 h-5 accent-brand-700" checked={credit} onChange={(e) => setCredit(e.target.checked)} />
      آجل / دفع جزئي
    </label>
  ) : null;

  const clearCart = async () => {
    if (!cart.lines.length) return;
    if ((await prompt({ title: 'مسح الفاتورة الحالية؟', confirmText: 'مسح', danger: true })) !== null) setCart(newCart());
  };

  return (
    <div className="flex gap-4 h-[calc(100vh-6.75rem)]">
      {/* المنتجات */}
      <section className="flex-1 flex flex-col min-w-0 bg-white rounded-xl border border-gray-200 shadow-sm">
        <div className="p-3 border-b border-gray-100 space-y-2">
          <div className="flex flex-wrap gap-2">
            <ToolButton icon="🧾" label="فاتورة جديدة" k="Ctrl + N" onClick={() => void newSale()} />
            <ToolButton icon="🔎" label="بحث" k="Ctrl + F" onClick={() => focusSearch()} />
            <ToolButton icon="🖨" label="طباعة آخر فاتورة" k="Ctrl + P" onClick={printLast} disabled={!lastSale} />
            <ToolButton icon="⌨" label="الاختصارات" onClick={() => setHelp(true)} />
          </div>
          <div className="relative">
            <Input
              ref={searchRef as any}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={onSearchKey}
              placeholder="امسح الباركود أو اكتب اسم/كود المنتج ثم Enter — للكمية: 3*الكود"
              data-search
              className="!text-lg !py-3 ps-11"
            />
            <span className="absolute start-3 top-1/2 -translate-y-1/2 text-xl">🔎</span>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <button onClick={() => setCat(null)} className={cx('px-3 py-1 rounded-full text-sm whitespace-nowrap cursor-pointer', !cat ? 'bg-brand-700 text-white' : 'bg-gray-100')}>
              الكل
            </button>
            {categories?.map((c) => (
              <button
                key={c.id}
                onClick={() => setCat(cat === c.id ? null : c.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-semibold whitespace-nowrap cursor-pointer border transition"
                style={cat === c.id ? { background: c.color, borderColor: c.color, color: '#fff' } : { background: `${c.color}14`, borderColor: `${c.color}55`, color: shade(c.color, -0.45) }}
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: cat === c.id ? '#fff' : c.color }} />
                {c.name}
              </button>
            ))}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-3 grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] auto-rows-max gap-3 content-start">
          {filtered.slice(0, 200).map((p) => (
            <ProductCard key={p.id} p={p} flash={flashId === p.id} onAdd={onCardAdd} />
          ))}
          {products && filtered.length === 0 && <div className="col-span-full text-center text-gray-400 py-10">لا توجد منتجات مطابقة</div>}
        </div>
      </section>

      {/* الفاتورة */}
      <section className="w-[460px] shrink-0 flex flex-col bg-white rounded-xl border border-gray-200 shadow-sm">
        <div className="flex justify-between items-center px-4 py-1.5 border-b border-gray-100">
          <b>الفاتورة الحالية</b>
          <div className="flex gap-1">
            <Badge>{cart.lines.length} صنف</Badge>
            <button onClick={clearCart} className="text-sm font-semibold text-red-600 hover:bg-red-50 rounded-lg px-3 py-1.5 cursor-pointer">🗑 مسح الكل</button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {cart.lines.length === 0 && <div className="text-center text-gray-400 py-16">امسح منتجًا أو اختره لبدء الفاتورة</div>}
          {cart.lines.map((l) => (
            <div key={l.key} className="px-3 py-1.5 border-b border-gray-100">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm truncate flex-1" title={l.name}>{l.name}</span>
                {l.packages.length > 0 && (
                  <select
                    aria-label="وحدة البيع"
                    className="h-8 rounded-lg border border-gray-300 text-xs font-bold px-1 bg-white cursor-pointer"
                    value={l.packageId ? `${l.packageId}|${l.location}` : ''}
                    onChange={(e) => {
                      const [pid, loc] = e.target.value.split('|');
                      changeUnit(l, pid ? Number(pid) : null, (loc as any) || 'SHOP');
                    }}
                  >
                    <option value="">قطعة</option>
                    {l.packages.map((k) => (
                      <option key={k.id} value={`${k.id}|SHOP`}>
                        {k.name} {k.pieces} — من المحل
                      </option>
                    ))}
                    {l.packages
                      .filter((k) => l.warehouse.some((w) => w.packSize === k.pieces && w.packs > 0))
                      .map((k) => (
                        <option key={'w' + k.id} value={`${k.id}|WAREHOUSE`}>
                          {k.name} {k.pieces} — من المخزن
                        </option>
                      ))}
                  </select>
                )}
                <span className="font-bold num shrink-0">{money(l.quantity * l.unitPrice - l.discount)}</span>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <div className="flex items-center rounded-xl border border-gray-300 overflow-hidden">
                  <button className="w-9 h-9 bg-gray-50 hover:bg-gray-200 active:bg-gray-300 text-xl font-bold cursor-pointer" title="نقص 1" aria-label="نقص الكمية" onClick={() => l.quantity > 1 && setLine(l.key, { quantity: r2(l.quantity - 1) })}>
                    −
                  </button>
                  <button
                    className="min-w-12 h-9 px-2 text-lg font-extrabold num hover:bg-brand-50 cursor-pointer"
                    title="اضغط لإدخال الكمية بلوحة الأرقام"
                    onClick={() =>
                      openPad({
                        title: `الكمية — ${l.name}`,
                        value: l.quantity,
                        decimals: !l.packSize,
                        quick: [1, 2, 3, 5, 6, 10, 12, 24].map((v) => ({ label: String(v), value: v })),
                        hint: `المتاح: ${available(l).label}`,
                        onConfirm: (n) => (!(n > 0) ? toast.err('الكمية يجب أن تكون أكبر من صفر') : l.packSize && n % 1 ? toast.err('الكرتونة بالعدد الصحيح') : setLine(l.key, { quantity: r2(n) })),
                      })
                    }
                  >
                    {qty(l.quantity)}
                    {l.packSize ? <span className="text-[10px] font-bold text-brand-700 ms-1">{l.packName}</span> : null}
                  </button>
                  <button className="w-9 h-9 bg-gray-50 hover:bg-gray-200 active:bg-gray-300 text-xl font-bold cursor-pointer" title="زيادة 1" aria-label="زيادة الكمية" onClick={() => setLine(l.key, { quantity: r2(l.quantity + 1) })}>
                    +
                  </button>
                </div>
                <span className="text-gray-400 text-sm">×</span>
                {can('sales.edit_price') ? (
                  <PadField value={l.unitPrice} title="سعر الوحدة" onClick={() => openPad({ title: `سعر البيع — ${l.name}`, value: l.unitPrice, decimals: true, hint: `السعر الأصلي ${money(l.listPrice)}`, onConfirm: (n) => setLine(l.key, { unitPrice: r2(n) }) })} />
                ) : (
                  <span className="num text-sm">{money(l.unitPrice)}</span>
                )}
                {can('sales.discount') && (
                  <PadField value={l.discount} placeholder="خصم" title="خصم على الصنف" onClick={() => openPad({ title: `خصم على — ${l.name}`, value: l.discount || '', decimals: true, onConfirm: (n) => setLine(l.key, { discount: r2(Math.max(0, n)) }) })} />
                )}
                <span className="ms-auto" />
                <button onClick={() => removeLine(l.key)} className="w-9 h-9 shrink-0 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 text-lg cursor-pointer" title="حذف الصنف من الفاتورة" aria-label="حذف الصنف">
                  ✕
                </button>
              </div>
              {l.quantity > available(l).n + 0.0001 && (
                <div className="text-xs mt-1 flex flex-wrap items-center gap-2">
                  <span className="text-red-600">المتاح {available(l).label} فقط</span>
                  {l.location === 'SHOP' && l.warehouse.some((w) => w.packs > 0) && (
                    <>
                      <span className="rounded-md bg-blue-100 text-blue-800 font-bold px-2 py-0.5">🏬 في المخزن {packsText(l.warehouse, l.packages)}</span>
                      {can('inventory.transfer', 'inventory.adjust') && (
                        <button className="rounded-md bg-blue-600 text-white font-bold px-2 py-0.5 cursor-pointer" onClick={() => moveOne(l)} data-pos-move>
                          ⇄ انقل كرتونة للمحل
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
              {l.packSize ? <div className="text-[11px] text-gray-500">= {qty(l.quantity * l.packSize)} قطعة{l.location === 'WAREHOUSE' ? ' · من المخزن' : ''}</div> : null}
            </div>
          ))}
        </div>

        <div className="border-t border-gray-200 p-2.5 space-y-1.5 bg-gray-50/60">
          <div className="flex gap-2 items-center">
            <span className="text-sm text-gray-600 w-24 shrink-0">العميل</span>
            <div className="flex-1 relative" title="العميل">
              {wholesale && <span className="absolute -top-2 end-2 z-10 rounded-full bg-violet-600 text-white text-[10px] font-bold px-2" data-wholesale>🏷 أسعار جملة</span>}
              <Select value={cart.customerId ?? ''} onChange={(e) => setCart((c) => ({ ...c, customerId: e.target.value ? Number(e.target.value) : null }))}>
                <option value="">عميل نقدي (بدون تسجيل)</option>
                {customers?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.isWholesale ? ' 🏷 جملة' : ''}
                    {c.phone ? ` — ${c.phone}` : ''}
                    {c.balance > 0 ? ` (عليه ${money(c.balance)})` : ''}
                  </option>
                ))}
              </Select>
            </div>
            {can('customers.manage') && (
              <Button variant="outline" onClick={() => setNewCust(true)} title="عميل جديد">
                +
              </Button>
            )}
          </div>
          {can('sales.discount') && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-gray-600 w-24 shrink-0">خصم الفاتورة</span>
              <PadField big value={cart.discount} placeholder="0.00" title="خصم على إجمالي الفاتورة" onClick={() => openPad({ title: 'خصم على الفاتورة', value: cart.discount || '', decimals: true, onConfirm: (n) => setCart((c) => ({ ...c, discount: r2(Math.max(0, n)) })) })} />
              {!user!.isOwner && <span className={cx('text-xs', discOver ? 'text-red-600 font-bold' : 'text-gray-500')}>حد {user!.discountLimitPercent}%{totalDiscount > 0 && ` · ${discPct.toFixed(1)}%`}</span>}
              {creditToggle}
            </div>
          )}
          {!can('sales.discount') && can('sales.credit') && <div className="flex justify-end">{creditToggle}</div>}

          <div className="rounded-lg bg-white border border-gray-200 px-3 py-2 space-y-0.5 text-sm">
            {(totalDiscount > 0 || tax > 0) && <Row label="المجموع" v={gross} />}
            {totalDiscount > 0 && <Row label="الخصم" v={-totalDiscount} />}
            {tax > 0 && <Row label={`ضريبة ${taxRate}%`} v={tax} />}
            <div className={cx('flex justify-between items-center text-2xl font-extrabold text-brand-800', (totalDiscount > 0 || tax > 0) && 'pt-1 border-t border-gray-100')}>
              <span>الإجمالي</span>
              <span className="num">{money(total)}</span>
            </div>
          </div>

          <div className="flex gap-1.5 flex-wrap">
            {methods?.map((m) => (
              <button key={m.id} onClick={() => setMethodId(m.id)} className={cx('flex-1 min-w-[84px] px-2 py-2 rounded-xl text-sm font-bold border-2 cursor-pointer transition active:scale-95', methodId === m.id ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-gray-300 hover:border-brand-600')}>
                {m.name}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600 w-24 shrink-0">{credit ? 'المدفوع الآن' : 'المبلغ المستلم'}</span>
            <PadField
              big
              value={received === '' ? null : Number(received)}
              placeholder={credit ? '0.00' : money(total)}
              title="اضغط لإدخال المبلغ"
              onClick={() =>
                openPad({
                  title: credit ? 'المدفوع الآن' : 'المبلغ المستلم من العميل',
                  value: received,
                  decimals: true,
                  quick: credit ? [] : cashQuick(total),
                  hint: `إجمالي الفاتورة ${money(total)}`,
                  onConfirm: (n) => setReceived(String(r2(Math.max(0, n)))),
                })
              }
            />
            {received !== '' && (
              <button className="text-xs text-gray-500 hover:text-gray-800 underline cursor-pointer" onClick={() => setReceived('')}>
                بالضبط
              </button>
            )}
            {change > 0 && (
              <span className="text-sm">
                الباقي للعميل: <b className="text-brand-700 num text-lg">{money(change)}</b>
              </span>
            )}
          </div>
          {credit && (
            <div className="text-sm text-end">
              المتبقي على العميل: <b className="text-red-600 num">{money(due)}</b>
              {customer && !customer.creditEnabled && <span className="text-red-600 text-xs ms-2">الآجل غير مفعّل لهذا العميل</span>}
            </div>
          )}
          <ErrorBox>{err}</ErrorBox>
          <Button id="pos-checkout" size="xl" variant="success" className="w-full !py-3.5" loading={busy} disabled={!cart.lines.length} onClick={() => tryCheckout()}>
            ✔ إتمام البيع <Kbd light>Ctrl + Enter</Kbd>
          </Button>
        </div>
      </section>

      <Modal open={!!done} onClose={() => (setDone(null), focusSearch())} title="تم حفظ الفاتورة ✔" size="sm"
        footer={
          <>
            <Button variant="outline" size="lg" className="!border-green-500 !text-green-700" onClick={() => openWhatsApp(done.customerPhone, saleText(done, settings))} data-wa>
              📲 واتساب
            </Button>
            <Button variant="outline" size="lg" onClick={() => printReceipt(done, settings)}>
              🖨 طباعة الفاتورة <Kbd>Ctrl + P</Kbd>
            </Button>
            <Button autoFocus size="lg" onClick={() => (setDone(null), focusSearch())}>
              فاتورة جديدة <Kbd light>Enter</Kbd>
            </Button>
          </>
        }
      >
        {done && (
          <div className="text-center space-y-2">
            <div className="text-gray-500">رقم الفاتورة</div>
            <div className="text-2xl font-bold num">{done.invoiceNumber}</div>
            <div className="text-4xl font-extrabold text-brand-700">
              <Money v={done.total} />
            </div>
            {done.change > 0 && (
              <div className="text-xl">
                الباقي للعميل: <b className="num">{money(done.change)}</b>
              </div>
            )}
            {done.due > 0 && <div className="text-red-600 font-semibold">آجل على {done.customerName}: {money(done.due)}</div>}
          </div>
        )}
      </Modal>

      <NumPad req={pad} onClose={() => (setPad(null), focusSearch())} />
      <ShortcutsHelp open={help} onClose={() => (setHelp(false), focusSearch())} />

      <QuickCustomer
        open={newCust}
        onClose={() => setNewCust(false)}
        onSaved={(c) => {
          reloadCustomers();
          setCart((x) => ({ ...x, customerId: c.id }));
        }}
      />
    </div>
  );
}

/** بطاقة منتج في الكاشير — memo حتى لا يُعاد رسم كل البطاقات عند تعديل الفاتورة */
const ProductCard = memo(function ProductCard({ p, flash, onAdd }: { p: any; flash: boolean; onAdd: (p: any) => void }) {
  const color: string = p.categoryColor || '#64748b';
  const shop = p.shopQty ?? p.stockQty; // الكاشير بيبيع من المحل
  const wh = p.warehouseQty ?? 0;
  const out = shop <= 0 && wh <= 0;
  const onlyWh = shop <= 0 && wh > 0;
  return (
    <button
      type="button"
      onClick={() => onAdd(p)}
      title={`${p.name}${p.barcode ? ` — ${p.barcode}` : ''}`}
      style={{ '--c': color, borderColor: flash ? color : undefined } as CSSProperties}
      className={cx(
        'group relative flex flex-col text-start rounded-2xl border-2 border-gray-200 bg-white overflow-hidden cursor-pointer select-none',
        'transition duration-150 hover:border-[var(--c)] hover:shadow-lg hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]',
        'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-200',
        flash && 'ring-4 ring-brand-200 scale-[0.98]',
      )}
    >
      <span className="h-1.5 w-full shrink-0" style={{ background: color }} />
      <div className="relative">
        <ProductImage path={p.imagePath} color={color} className="w-full h-28 bg-white p-2" iconSize={52} />
        {out && <span className="absolute top-2 start-2 rounded-full bg-red-600 text-white text-[11px] font-bold px-2 py-0.5">نفد</span>}
        {onlyWh && <span className="absolute top-2 start-2 rounded-full bg-blue-600 text-white text-[11px] font-bold px-2 py-0.5">في المخزن بس</span>}
        {!out && !onlyWh && p.lowStock && <span className="absolute top-2 start-2 rounded-full bg-amber-500 text-white text-[11px] font-bold px-2 py-0.5">قليل</span>}
      </div>
      <div className="flex flex-col flex-1 gap-1.5 p-3 pt-2 border-t border-gray-100">
        <CategoryBadge name={p.categoryName} color={color} />
        <div className="font-bold text-[0.92rem] leading-5 text-gray-900 line-clamp-2 min-h-10 break-words">{p.name}</div>
        <div className="mt-auto flex items-baseline justify-between gap-2">
          <span className="text-xl font-extrabold text-brand-800 num">{money(p.sellingPrice)}</span>
          <span className="text-xs text-gray-500 truncate">/ {p.unitName}</span>
        </div>
        <div className={cx('text-[11px] flex justify-between gap-1', out || onlyWh ? 'text-red-600 font-bold' : p.lowStock ? 'text-amber-600 font-semibold' : 'text-gray-500')}>
          <span>🏪 المحل: <span className="num">{qty(Math.max(0, shop))}</span></span>
          {wh > 0 && <span className="text-blue-700 font-semibold">🏬 {qty(wh)}</span>}
        </div>
      </div>
    </button>
  );
});

function ToolButton({ icon, label, k, onClick, disabled }: { icon: string; label: string; k?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border-2 border-gray-200 bg-white text-sm font-bold text-gray-800 hover:border-brand-600 hover:bg-brand-50 active:scale-95 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
    >
      <span className="text-lg">{icon}</span>
      {label}
      {k && <Kbd>{k}</Kbd>}
    </button>
  );
}

/** حقل رقمي يُفتح بلوحة الأرقام عند الضغط */
function PadField({ value, placeholder, title, onClick, big }: { value: number | null | undefined; placeholder?: string; title: string; onClick: () => void; big?: boolean }) {
  const empty = value === null || value === undefined || value === 0;
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cx(
        'inline-flex items-center justify-between gap-2 rounded-xl border-2 border-gray-300 bg-white hover:border-brand-600 active:scale-95 transition cursor-pointer num',
        big ? 'h-10 min-w-32 px-3 text-lg font-bold' : 'h-9 min-w-16 px-2 text-sm',
      )}
    >
      <span className={empty ? 'text-gray-400' : ''}>{empty ? placeholder ?? '0' : money(value)}</span>
      <span className="text-base opacity-60">🔢</span>
    </button>
  );
}

function Row({ label, v }: { label: string; v: number }) {
  return (
    <div className="flex justify-between text-gray-600">
      <span>{label}</span>
      <span className="num">{money(v)}</span>
    </div>
  );
}

function QuickCustomer({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (c: any) => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [creditEnabled, setCE] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  const save = async () => {
    try {
      const c = await post('/customers', { name, phone, creditEnabled });
      toast.ok('تمت إضافة العميل');
      onSaved(c);
      setName('');
      setPhone('');
      onClose();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="عميل جديد" size="sm" footer={<Button onClick={save} disabled={name.trim().length < 2}>حفظ</Button>}>
      <div className="space-y-3">
        <Field label="الاسم" required>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="الهاتف">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" />
        </Field>
        <Check label="السماح بالبيع الآجل" checked={creditEnabled} onChange={setCE} />
        <ErrorBox>{err}</ErrorBox>
      </div>
    </Modal>
  );
}
