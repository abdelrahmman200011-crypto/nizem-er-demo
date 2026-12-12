import { useEffect, useMemo, useState, KeyboardEvent, ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, post, put, qs, uid } from '../api';
import { useAuth } from '../auth';
import { FirstTip, Help, LocBadge, packsText } from '../loc';
import { Badge, Button, Card, cx, DateRange, daysAgo, Empty, ErrorBox, ExportButtons, Field, fdt, Input, Modal, Money, money, PageHeader, qty, Select, Spinner, Textarea, today, useFetch, usePrompt, useToast } from '../ui';
import { matches } from '../search';

const ST: Record<string, [string, any]> = { DRAFT: ['مسودة — لم تُستلم', 'amber'], REVIEW: ['📥 بانتظار مراجعتك', 'blue'], RECEIVED: ['مستلمة', 'green'], CANCELLED: ['ملغاة', 'red'] };

export default function Purchases() {
  const { can } = useAuth();
  return can('purchases.manage') ? <OwnerPurchases /> : <MyReceipts />;
}

/** العامل: البضاعة اللي استلمها وحالتها — من غير أي مبالغ */
function MyReceipts() {
  const { data, loading } = useFetch<any[]>('/purchases/mine');
  return (
    <>
      <PageHeader title="استلام البضاعة" sub="سجّل اللي المندوب جابه — المالك بيكتب الأسعار ويأكد" actions={<Link to="/purchases/new"><Button size="lg">📥 استلام بضاعة جديدة</Button></Link>} />
      <Card title="اللي استلمته قبل كده">
        {loading && !data ? <Spinner /> : !data?.length ? <Empty>لسه ما استلمتش بضاعة</Empty> : (
          <div className="divide-y divide-gray-100">
            {data.map((p) => (
              <div key={p.id} className="p-3" data-mine={p.id}>
                <div className="flex flex-wrap gap-2 items-center">
                  <b className="num">{p.internalNumber}</b>
                  <span>{p.supplierName}</span>
                  <span className="text-xs text-gray-500">{fdt(p.createdAt)}</span>
                  <span className="ms-auto"><Badge tone={p.status === 'REVIEW' ? 'amber' : ST[p.status]?.[1]}>{p.status === 'REVIEW' ? '⏳ عند المالك' : p.status === 'RECEIVED' ? '✔ اتأكدت ودخلت' : ST[p.status]?.[0]}</Badge></span>
                </div>
                <div className="text-sm text-gray-600 mt-1">
                  {p.items.map((i: any, k: number) => <span key={k} className="me-3">{i.name}: {i.packSize ? `${qty(i.packs)} ${i.packName}` : `${qty(i.quantity)} قطعة`}</span>)}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

function OwnerPurchases() {
  const nav = useNavigate();
  const { data: waiting, reload: reloadWaiting } = useFetch<any[]>('/purchases?status=REVIEW&from=2000-01-01');
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const [status, setStatus] = useState('');
  const { data, loading, reload } = useFetch<any[]>(`/purchases${qs({ from, to, status })}`);
  const [open, setOpen] = useState<number | null>(null);
  const rows = data ?? [];
  const rec = rows.filter((r) => r.status === 'RECEIVED');
  return (
    <>
      <PageHeader title="المشتريات والاستلام" sub="المخزون والمديونية لا يتغيران إلا بعد تأكيد استلام البضاعة" actions={<Link to="/purchases/new"><Button>+ فاتورة شراء</Button></Link>} />
      {(waiting?.length ?? 0) > 0 && (
        <div className="mb-3 rounded-xl bg-violet-50 border-2 border-violet-200 p-3" data-waiting>
          <div className="font-bold text-violet-900 mb-2">📥 بضاعة استلمها العامل ومستنية أسعارك ({waiting!.length})</div>
          <div className="flex flex-wrap gap-2">
            {waiting!.map((p) => (
              <Button key={p.id} variant="outline" onClick={() => nav(`/purchases/${p.id}/edit`)}>
                {p.internalNumber} — {p.supplierName} ({p.itemsCount} صنف) · {p.userName} ← راجع
              </Button>
            ))}
          </div>
        </div>
      )}
      <Card>
        <div className="flex flex-wrap gap-2 items-center justify-between p-3 border-b border-gray-100">
          <DateRange from={from} to={to} onChange={(f, t) => (setFrom(f), setTo(t))} />
          <div className="flex gap-2">
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="!w-40">
              <option value="">كل الحالات</option>
              <option value="DRAFT">مسودات</option>
              <option value="REVIEW">بانتظار مراجعتك</option>
              <option value="RECEIVED">مستلمة</option>
              <option value="CANCELLED">ملغاة</option>
            </Select>
            <ExportButtons filename="purchases" rows={rows.map((r) => ({ ...r, createdAt: fdt(r.createdAt), status: ST[r.status][0] }))} columns={[{ key: 'internalNumber', label: 'الرقم' }, { key: 'invoiceNumber', label: 'فاتورة المورد' }, { key: 'supplierName', label: 'المورد' }, { key: 'createdAt', label: 'التاريخ' }, { key: 'total', label: 'الإجمالي' }, { key: 'paid', label: 'المدفوع' }, { key: 'remaining', label: 'المتبقي' }, { key: 'status', label: 'الحالة' }]} />
          </div>
        </div>
        {loading && !data ? <Spinner /> : !rows.length ? <Empty /> : (
          <table className="tbl">
            <thead><tr><th>الرقم</th><th>فاتورة المورد</th><th>المورد</th><th>التاريخ</th><th>الأصناف</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th><th>الحالة</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="cursor-pointer" onClick={() => (p.status === 'REVIEW' ? nav(`/purchases/${p.id}/edit`) : setOpen(p.id))}>
                  <td className="num font-semibold text-brand-700">{p.internalNumber}</td>
                  <td className="num">{p.invoiceNumber ?? '—'}</td>
                  <td>{p.supplierName}</td>
                  <td className="text-gray-500">{fdt(p.createdAt)}</td>
                  <td className="num">{p.itemsCount}</td>
                  <td><Money v={p.total} /></td>
                  <td><Money v={p.paid} /></td>
                  <td>{p.remaining > 0 ? <Money v={p.remaining} className="text-red-600" /> : '—'}</td>
                  <td><Badge tone={ST[p.status][1]}>{ST[p.status][0]}</Badge></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={5}>المستلم ({rec.length})</td><td><Money v={rec.reduce((a, r) => a + r.total, 0)} /></td><td><Money v={rec.reduce((a, r) => a + r.paid, 0)} /></td><td><Money v={rec.reduce((a, r) => a + r.remaining, 0)} /></td><td /></tr></tfoot>
          </table>
        )}
      </Card>
      {open && <PurchaseDetail id={open} onClose={() => setOpen(null)} onChanged={() => (reload(), reloadWaiting())} />}
    </>
  );
}

interface PLine {
  key: string;
  productId: number; // 0 = سطر من الصورة لسه ما اتربطش بمنتج
  name: string;
  sellingPrice: number; // سعر البيع الحالي للقطعة
  newSell: string; // سعر البيع الجديد ('' = زي ما هو)
  packSize: number | null; // null = بالقطعة
  packName: string;
  quantity: string; // قطع أو كراتين
  unitCost: string; // سعر القطعة أو الكرتونة
  toWh: number; // عدد اللي داخل المخزن (بوحدة «اتشال كـ»)
  whSize: number; // اتشال في المخزن كـ: 1 = قطع فكة، أو عبوة فيها كام قطعة
  lastPieceCost: number | null;
  rawName?: string;
  rawQty?: string; // زي ما هو مكتوب في الورقة
  issues?: string[];
  suggestions?: { id: number; name: string; score: number }[];
}
interface PDraft {
  ref: string;
  supplierId: string;
  invoiceNumber: string;
  lines: PLine[];
  discount: string;
  pay: 'cash' | 'part' | 'credit';
  paid: string;
  methodId: string;
  notes: string;
  scanId: number | null;
  scanPages: number;
  scanWarnings: string[];
  scanOk: boolean | null;
}
const DRAFT_KEY = 'nizem.desk.purchaseDraft.v2';
const newPDraft = (): PDraft => ({ ref: uid(), supplierId: '', invoiceNumber: '', lines: [], discount: '', pay: 'cash', paid: '', methodId: '', notes: '', scanId: null, scanPages: 0, scanWarnings: [], scanOk: null });
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const lineKey = () => Math.random().toString(36).slice(2, 10);
const linePieces = (l: PLine) => (Number(l.quantity) || 0) * (l.packSize ?? 1);
const whPieces = (l: PLine) => l.toWh * l.whSize;
const shopPieces = (l: PLine) => Math.max(0, linePieces(l) - whPieces(l));
const maxWh = (l: PLine, size = l.whSize) => Math.floor(linePieces(l) / size + 1e-9);
const pieceCost = (l: PLine) => (l.packSize ? (Number(l.unitCost) || 0) / l.packSize : Number(l.unitCost) || 0);
const whLabel = (size: number, name?: string) => (size === 1 ? 'قطعة فكة' : `${name ?? 'كرتونة'} ${size}`);

async function toJpegB64(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}

/** هامش المحل المعتاد (الوسيط) — لو المنتج جديد ومالوش هامش قديم */
function typicalRatio(products: any[]) {
  const rs = products.map((p) => (p.avgCost > 0 && p.sellingPrice > 0 ? p.sellingPrice / p.avgCost : 0)).filter((r) => r > 1.01 && r < 4).sort((a, b) => a - b);
  return rs.length >= 3 ? rs[Math.floor(rs.length / 2)] : 1.25;
}
/** سعر البيع المقترح: نفس نسبة مكسب المنتج على التكلفة الجديدة، مقرب لأقرب جنيه، وعمره ما ينزل عن التكلفة ولا عن السعر الحالي */
export function suggestSell(pc: number, p: any, ratio: number): number | null {
  if (!(pc > 0)) return null;
  const base = p?.avgCost > 0 ? p.avgCost : p?.purchasePrice > 0 ? p.purchasePrice : 0;
  let k = base > 0 && p?.sellingPrice > 0 ? p.sellingPrice / base : ratio;
  if (!(k > 1.02) || k > 4) k = ratio;
  let s = Math.round(pc * k);
  if (s <= pc) s = Math.ceil(pc + 0.5);
  if (p?.sellingPrice > 0 && p.sellingPrice >= s) return p.sellingPrice; // التكلفة نزلت أو زي ما هي: نسيب السعر
  return s;
}

export function PurchaseForm() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const prompt = usePrompt();
  const { can, user } = useAuth();
  const draftKey = `${DRAFT_KEY}.${user?.id ?? 0}`; // مسودة لكل مستخدم — العامل ما يشوفش مسودة المالك
  const owner = can('purchases.manage'); // العامل: كميات بس من غير أسعار
  const { data: suppliers, reload: reloadSup } = useFetch<any[]>(owner ? '/suppliers' : '/suppliers/names');
  const { data: products, reload: reloadProducts } = useFetch<any[]>('/products?status=active');
  const { data: methods } = useFetch<any[]>(owner ? '/payment-methods' : null);
  const [review, setReview] = useState<{ by: string; number: string } | null>(null);
  const [d, setD] = useState<PDraft>(() => {
    if (id) return newPDraft();
    try {
      const x = JSON.parse(localStorage.getItem(draftKey) || 'null');
      if (x?.ref && Array.isArray(x.lines)) return x;
    } catch {
      /* */
    }
    return newPDraft();
  });
  const set = (patch: Partial<PDraft>) => setD((x) => ({ ...x, ...patch }));
  const setLine = (key: string, patch: Partial<PLine>) => setD((x) => ({ ...x, lines: x.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const { data: memory } = useFetch<Record<number, any>>(d.supplierId ? `/suppliers/${d.supplierId}/last-items` : null, [d.supplierId]);
  const [term, setTerm] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [newSup, setNewSup] = useState('');
  const [choose, setChoose] = useState<PLine | null>(null);
  const [drag, setDrag] = useState(false);

  useEffect(() => {
    if (id) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify(d));
    } catch {
      /* */
    }
  }, [d, id]);
  // تعديل مسودة محفوظة، أو مراجعة بضاعة استلمها العامل
  useEffect(() => {
    if (!id) return;
    get<any>(`/purchases/${id}`).then((p) => {
      if (p.status === 'REVIEW') setReview({ by: p.userName, number: p.internalNumber });
      setD({
        ...newPDraft(),
        supplierId: String(p.supplierId),
        invoiceNumber: p.invoiceNumber ?? '',
        discount: p.discount ? String(p.discount) : '',
        pay: p.status === 'REVIEW' ? 'cash' : p.plannedPaid > 0 ? (p.plannedPaid >= p.total - 0.004 ? 'cash' : 'part') : 'credit',
        paid: p.plannedPaid ? String(p.plannedPaid) : '',
        methodId: p.paymentMethodId ? String(p.paymentMethodId) : '',
        notes: p.notes ?? '',
        scanId: p.scan?.id ?? null,
        scanPages: p.scan?.pages ?? 0,
        lines: p.items.map((i: any) => {
          const price = i.packSize ? r2(i.lineTotal / (i.packs || 1)) : i.unitCost;
          return {
            key: lineKey(),
            productId: i.productId,
            name: i.product.name,
            sellingPrice: i.product.sellingPrice ?? 0,
            newSell: '',
            packSize: i.packSize ?? null,
            packName: i.packName ?? 'كرتونة',
            quantity: String(i.packSize ? i.packs : i.quantity),
            unitCost: price > 0 ? String(price) : '',
            toWh: i.toWarehousePacks ?? 0,
            whSize: i.whPackSize ?? i.packSize ?? 1,
            lastPieceCost: null,
            rawName: i.rawName ?? undefined,
          };
        }),
      });
    });
  }, [id]);
  useEffect(() => {
    if (methods && !d.methodId) set({ methodId: String(methods.find((m) => m.code === 'cash')?.id ?? '') });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [methods, d.methodId]);

  const pmap = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const ratio = useMemo(() => typicalRatio(products ?? []), [products]);
  const hits = useMemo(() => {
    const t = term.trim();
    if (!t) return [];
    return (products ?? []).filter((p) => p.barcode === t || matches(t, p.name, p.sku)).slice(0, 8);
  }, [term, products]);

  /** صنف جديد: ذاكرة المورد (آخر عبوة وسعر وتوزيع) ← باركود الكرتونة ← عبوة المنتج للمورد ← بالقطعة */
  const lineFor = (p: any, pkg?: { pieces: number; name: string } | null, base?: Partial<PLine>): PLine => {
    const m = memory?.[p.id];
    const supId = Number(d.supplierId) || null;
    const size = pkg?.pieces ?? (base && 'packSize' in base ? base.packSize : undefined) ?? m?.packSize ?? p.packages?.find((k: any) => k.supplierId === supId)?.pieces ?? p.packages?.find((k: any) => !k.supplierId)?.pieces ?? null;
    const name = pkg?.name ?? base?.packName ?? m?.packName ?? p.packages?.find((k: any) => k.pieces === size)?.name ?? 'كرتونة';
    const pc = m?.pieceCost ?? p.purchasePrice ?? 0;
    const unitCost = base?.unitCost ?? (owner ? String(size ? (m?.packSize === size && m?.unitCost ? m.unitCost : r2(pc * size)) : pc || '') : '');
    const quantity = base?.quantity ?? '1';
    const l: PLine = {
      key: base?.key ?? lineKey(),
      productId: p.id,
      name: p.name,
      sellingPrice: p.sellingPrice ?? 0,
      newSell: '',
      packSize: size,
      packName: name,
      quantity,
      unitCost,
      toWh: 0,
      whSize: size ?? m?.whPackSize ?? 1,
      lastPieceCost: m?.pieceCost ?? p.purchasePrice ?? null,
      rawName: base?.rawName,
      rawQty: base?.rawQty,
      issues: base?.issues,
    };
    // الكراتين المقفولة بتروح المخزن افتراضيًا (إلا لو المورد ده عادته يروح المحل)
    if (size) l.toWh = base?.toWh ?? (m?.toWarehouse === 'none' ? 0 : maxWh(l));
    return l;
  };
  const add = (p: any, pkg?: { pieces: number; name: string } | null) => {
    setD((x) => ({ ...x, lines: [...x.lines, lineFor(p, pkg)] }));
    setTerm('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const t = term.trim();
    const exact = products?.find((p) => p.barcode === t || p.sku === t);
    if (exact) return add(exact);
    const byPack = products?.find((p) => (p.packages ?? []).some((k: any) => k.barcode === t));
    if (byPack) return add(byPack, byPack.packages.find((k: any) => k.barcode === t));
    if (hits.length === 1) return add(hits[0]);
    if (!hits.length) toast.err('المنتج غير مسجل — أضفه أولًا من شاشة المنتجات');
  };

  /** أحجام العبوات المعروفة للمنتج (عبوة المورد ده الأول) */
  const sizeOptions = (l: PLine) => {
    const p = pmap.get(l.productId);
    const supId = Number(d.supplierId) || null;
    const opts = new Map<number, string>();
    for (const k of [...(p?.packages ?? [])].sort((a: any, b: any) => (b.supplierId === supId ? 1 : 0) - (a.supplierId === supId ? 1 : 0))) if (!opts.has(k.pieces)) opts.set(k.pieces, k.name);
    if (l.packSize && !opts.has(l.packSize)) opts.set(l.packSize, l.packName);
    return [...opts.entries()];
  };
  const askSize = async (title: string) => {
    const n = await prompt({ title, input: 'عدد القطع', message: 'مثال: نص دستة = 6، دستة = 12' });
    if (n === null) return null;
    if (!(Number(n) >= 2) || Number(n) % 1) {
      toast.err('اكتب عدد صحيح 2 أو أكثر');
      return null;
    }
    return Number(n);
  };
  const changeUnit = async (l: PLine, v: string) => {
    let size: number | null = null;
    let name = 'كرتونة';
    if (v === 'custom') {
      size = await askSize(`${l.name} — العبوة فيها كام قطعة؟`);
      if (!size) return;
    } else if (v) {
      size = Number(v);
      name = sizeOptions(l).find(([z]) => z === size)?.[1] ?? 'كرتونة';
    }
    const pc = pieceCost(l); // نحافظ على تكلفة القطعة
    const next: PLine = { ...l, packSize: size, packName: name, unitCost: pc ? String(r2(size ? pc * size : pc)) : l.unitCost, quantity: size ? String(Math.max(1, Math.round(Number(l.quantity) || 1))) : l.quantity };
    next.whSize = size ?? l.whSize;
    next.toWh = size ? maxWh(next) : Math.min(l.toWh, maxWh(next));
    setLine(l.key, next);
  };
  const changeWhSize = async (l: PLine, v: string) => {
    let size = Number(v);
    if (v === 'custom') {
      const n = await askSize(`${l.name} — هتتشال في المخزن عبوات فيها كام قطعة؟`);
      if (!n) return;
      size = n;
    }
    const next = { ...l, whSize: size };
    setLine(l.key, { whSize: size, toWh: Math.min(l.toWh || maxWh(next), maxWh(next)) });
  };

  const gross = r2(d.lines.reduce((a, l) => a + (Number(l.quantity) || 0) * (Number(l.unitCost) || 0), 0));
  const discount = Math.min(Number(d.discount) || 0, gross);
  const total = r2(gross - discount);
  const paid = d.pay === 'cash' ? total : d.pay === 'credit' ? 0 : Math.min(Number(d.paid) || 0, total);
  const allTo = (w: 'wh' | 'shop' | 'one') =>
    setD((x) => ({ ...x, lines: x.lines.map((l) => (!l.productId ? l : { ...l, toWh: w === 'shop' ? 0 : w === 'wh' ? maxWh(l) : Math.max(0, maxWh(l) - 1) })) }));
  const suggestFor = (l: PLine) => suggestSell(pieceCost(l), pmap.get(l.productId) ?? { sellingPrice: l.sellingPrice }, ratio);
  const priceChanges = d.lines.filter((l) => {
    const s = suggestFor(l);
    return l.productId && s && s !== l.sellingPrice && Number(l.newSell || l.sellingPrice) !== s;
  });
  const applyAllSuggestions = () => setD((x) => ({ ...x, lines: x.lines.map((l) => { const s = suggestFor(l); return l.productId && s && s !== l.sellingPrice ? { ...l, newSell: String(s) } : l; }) }));

  // ───── قراءة صورة الفاتورة
  const readFiles = async (files: FileList | File[] | null) => {
    const list = [...(files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    setReading(true);
    try {
      const pages: string[] = [];
      for (const f of list.slice(0, 6)) pages.push(await toJpegB64(f));
      const r = await post<any>('/invoice-scans', { supplierId: d.supplierId ? Number(d.supplierId) : undefined, pages });
      const lines: PLine[] = r.lines.map((x: any) => {
        const isPack = x.kind === 'pack' && x.packSize;
        const base: Partial<PLine> = {
          key: lineKey(),
          quantity: String(x.quantity ?? 1),
          unitCost: owner && x.unitPrice != null ? String(x.unitPrice) : '',
          packSize: isPack ? x.packSize : null,
          packName: x.packName ?? 'كرتونة',
          rawName: x.rawName,
          rawQty: [x.quantity, isPack ? `${x.packName ?? 'كرتونة'}${x.packSize ? ` (${x.packSize})` : ''}` : x.unit || 'قطعة', owner && x.unitPrice != null ? `× ${x.unitPrice}` : '', owner && x.lineTotal != null ? `= ${x.lineTotal}` : ''].filter(Boolean).join(' '),
          issues: x.status === 'ok' ? [] : x.issues,
        };
        const p = x.productId ? pmap.get(x.productId) : null;
        if (p) return lineFor(p, null, base);
        return { ...base, productId: 0, name: x.rawName, sellingPrice: 0, newSell: '', lastPieceCost: null, toWh: 0, whSize: x.packSize || 1, suggestions: x.suggestions } as PLine;
      });
      if (!r.supplierId && r.supplierName) setNewSup(r.supplierName);
      setD((x) => ({
        ...x,
        supplierId: x.supplierId || (r.supplierId ? String(r.supplierId) : ''),
        invoiceNumber: x.invoiceNumber || (r.invoiceNumber ?? ''),
        discount: r.totals?.discount ? String(r.totals.discount) : x.discount,
        lines: [...x.lines.filter((l) => !l.rawName), ...lines],
        scanId: r.scanId,
        scanPages: r.pages,
        scanWarnings: r.warnings ?? [],
        scanOk: r.totals?.ok ?? null,
      }));
      toast.ok(`اتقرا ${r.lines.length} صنف — ${r.summary.ok} جاهز، ${r.summary.check + r.summary.choose} محتاج مراجعة`);
    } catch (e) {
      toast.err(e);
    } finally {
      setReading(false);
    }
  };
  const chooseProduct = (l: PLine, p: any) => {
    setLine(l.key, lineFor(p, null, { ...l, key: l.key }));
    setChoose(null);
  };

  const addSupplier = async () => {
    try {
      const r = await post<{ id: number }>('/suppliers', { name: newSup.trim() });
      await reloadSup();
      set({ supplierId: String(r.id) });
      setNewSup('');
    } catch (e) {
      toast.err(e);
    }
  };

  const save = async (receive: boolean) => {
    setErr('');
    if (!d.supplierId) return setErr('اختر المورد');
    if (!d.lines.length) return setErr('أضف منتجًا واحدًا على الأقل');
    if (d.lines.some((l) => !l.productId)) return setErr('اختار المنتج للسطور الصفرا الأول');
    for (const l of d.lines) {
      if (!(Number(l.quantity) > 0)) return setErr(`راجع العدد لـ«${l.name}»`);
      if (owner && receive && !(Number(l.unitCost) > 0)) return setErr(`اكتب سعر الشراء لـ«${l.name}»`);
      if (l.packSize && Number(l.quantity) % 1) return setErr(`عدد الكراتين لـ«${l.name}» لازم يكون رقم صحيح`);
      if (whPieces(l) > linePieces(l) + 1e-9) return setErr(`اللي داخل المخزن من «${l.name}» أكتر من الكمية`);
      if (l.newSell && !(Number(l.newSell) > 0)) return setErr(`راجع سعر البيع لـ«${l.name}»`);
    }
    if (owner && d.pay === 'part' && !(Number(d.paid) > 0)) return setErr('اكتب المبلغ المدفوع');
    const whText = (l: PLine) => `${l.name}: ${l.toWh} ${whLabel(l.whSize, l.whSize === l.packSize ? l.packName : sizeOptions(l).find(([z]) => z === l.whSize)?.[1])}`;
    const wh = d.lines.filter((l) => l.toWh > 0).map(whText);
    const shop = d.lines.filter((l) => shopPieces(l) > 0).map((l) => `${l.name}: ${qty(shopPieces(l))} قطعة`);
    if (receive || !owner) {
      const sells = d.lines.filter((l) => l.newSell && Number(l.newSell) !== l.sellingPrice).map((l) => `${l.name}: ${money(l.sellingPrice)} ← ${money(Number(l.newSell))}`);
      const ok = await prompt({
        title: owner ? 'تأكيد استلام البضاعة' : 'إرسال البضاعة للمالك يراجعها',
        message: `🏬 للمخزن: ${wh.join('، ') || 'لا شيء'}\n🏪 للمحل: ${shop.join('، ') || 'لا شيء'}${owner ? `\n💰 الإجمالي ${money(total)} — مدفوع ${money(paid)}${total - paid > 0.004 ? ` — باقي للمورد ${money(total - paid)}` : ''}` : '\n\nالبضاعة هتدخل المخزن والمحل بعد ما المالك يكتب الأسعار ويأكد.'}${sells.length ? `\n🏷 أسعار البيع الجديدة: ${sells.join('، ')}` : ''}`,
        confirmText: owner ? 'تأكيد الاستلام' : 'إرسال',
      });
      if (ok === null) return;
    }
    setBusy(true);
    const body = {
      clientRef: id ? undefined : d.ref,
      scanId: d.scanId ?? undefined,
      supplierId: Number(d.supplierId),
      invoiceNumber: d.invoiceNumber || null,
      items: d.lines.map((l) => ({
        productId: l.productId,
        quantity: Number(l.quantity),
        unitCost: owner ? Number(l.unitCost) || 0 : 0,
        packSize: l.packSize ?? undefined,
        packName: l.packSize ? l.packName : undefined,
        toWarehousePacks: l.toWh,
        warehousePackSize: l.toWh > 0 ? l.whSize : undefined,
        sellingPrice: owner && l.newSell && Number(l.newSell) !== l.sellingPrice ? Number(l.newSell) : undefined,
        rawName: l.rawName,
      })),
      discount: owner ? discount : 0,
      plannedPaid: owner ? paid : 0,
      paymentMethodId: owner && paid > 0 && d.methodId ? Number(d.methodId) : null,
      notes: d.notes,
      receive: owner && receive,
    };
    try {
      if (id) await put(`/purchases/${id}`, body);
      else await post('/purchases', body);
      if (!id) localStorage.removeItem(draftKey);
      toast.ok(!owner ? 'اتبعتت للمالك — هيكتب الأسعار ويأكد' : receive ? 'تم الاستلام: المخزن والمحل اتحدثوا وسُجلت مديونية المورد' : 'تم حفظ المسودة');
      nav('/purchases');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={review ? `مراجعة بضاعة ${review.number}` : id ? 'تعديل مسودة شراء' : owner ? 'فاتورة مورد جديدة' : 'استلام بضاعة من المندوب'}
        sub={owner ? 'كل صنف في كارت: اللي في الورقة ← المنتج ← العدد والسعر ← سعر البيع ← فين يتشال' : 'سجّل الأصناف والكميات بس — المالك هيكتب الأسعار'}
      />
      {review && <div className="mb-3 rounded-xl bg-violet-50 border border-violet-200 text-violet-900 p-3 font-semibold">📥 البضاعة دي استلمها {review.by} — راجع الكميات، واكتب سعر الشراء لكل صنف، وبعدين «تأكيد الاستلام».</div>}
      <FirstTip id={owner ? 'purchase.cards' : 'purchase.worker'}>
        {owner ? (
          <>
            كل صنف ليه كارت: <b>📄 في الورقة</b> = اللي المندوب كاتبه، <b>💰 سعر البيع</b> البرنامج بيقترحه بنفس مكسبك ومقرب لأقرب جنيه (تقدر تغيره)، و<b className="text-blue-800">🏬 المخزن</b> تختار يتشال فيه كام وإزاي (كراتين، نص دستة، أو قطع فكة) والباقي <b className="text-green-800">🏪 للمحل</b>.
          </>
        ) : (
          <>
            اكتب كل صنف <b>زي ما هو في الورقة</b> وعدده. وحدد كام يدخل <b className="text-blue-800">🏬 المخزن</b> والباقي <b className="text-green-800">🏪 للمحل</b>. الأسعار المالك هو اللي هيكتبها.
          </>
        )}
      </FirstTip>
      <div className="grid lg:grid-cols-4 gap-4">
        <div className="lg:col-span-3 space-y-3">
          <Card>
            <div
              className={cx('p-3 flex flex-wrap gap-2 items-start relative', drag && 'bg-sky-50 outline-2 outline-dashed outline-sky-400')}
              onDragOver={(e) => (e.preventDefault(), setDrag(true))}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => (e.preventDefault(), setDrag(false), readFiles(e.dataTransfer.files))}
            >
              <div className="relative flex-1 min-w-64">
                <Input value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={onKey} placeholder="➕ ضيف صنف: اكتب اسمه أو امسح الباركود" data-purchase-search />
                {hits.length > 0 && (
                  <div className="absolute z-10 inset-x-0 bg-white border border-gray-200 rounded-lg shadow-lg mt-1">
                    {hits.map((p) => (
                      <button key={p.id} onClick={() => add(p)} className="w-full text-start px-3 py-2 hover:bg-brand-50 flex justify-between cursor-pointer">
                        <span>{p.name}</span>
                        <span className="text-xs text-gray-500">
                          🏪 {qty(p.shopQty)} {packsText(p.warehouse, p.packages) && `· 🏬 ${packsText(p.warehouse, p.packages)}`}
                          {owner && p.purchasePrice != null && ` · آخر شراء ${money(p.purchasePrice)}`}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <label className={cx('inline-flex items-center gap-2 h-10 px-4 rounded-lg font-bold text-white cursor-pointer', reading ? 'bg-sky-400' : 'bg-sky-600 hover:bg-sky-700')} data-desk-read>
                {reading ? '⏳ جاري القراءة…' : '📷 اقرأ صورة الفاتورة'}
                <input type="file" accept="image/*" multiple className="hidden" disabled={reading} onChange={(e) => (readFiles(e.target.files), (e.target.value = ''))} aria-label="صور الفاتورة" />
              </label>
              <div className="w-full text-[11px] text-gray-400">أو اسحب صورة الفاتورة وارميها هنا</div>
            </div>
            {d.scanId && (
              <div className="px-3 pb-2 flex flex-wrap gap-2 items-center text-sm">
                {Array.from({ length: d.scanPages }, (_, i) => (
                  <a key={i} href={`/api/invoice-scans/${d.scanId}/page/${i}`} target="_blank" rel="noreferrer" className="text-sky-700 font-bold">
                    👁 الورقة الأصلية{d.scanPages > 1 ? ` ${i + 1}` : ''}
                  </a>
                ))}
                {d.scanOk && <span className="text-emerald-700 text-xs">✔ مجموع السطور مطابق لإجمالي الورقة</span>}
              </div>
            )}
            {d.scanWarnings.length > 0 && <div className="mx-3 mb-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm p-2">{d.scanWarnings.map((w, i) => <div key={i}>⚠ {w}</div>)}</div>}
          </Card>

          {!d.lines.length ? (
            <Card>
              <Empty>ابدأ بإضافة الأصناف أو اقرأ صورة الفاتورة</Empty>
            </Card>
          ) : (
            <>
              <div className="flex flex-wrap gap-2 items-center">
                <span className="text-sm font-bold text-gray-600">{d.lines.length} صنف</span>
                <Button size="sm" variant="outline" onClick={() => allTo('wh')}>🏬 الكل للمخزن</Button>
                <Button size="sm" variant="outline" onClick={() => allTo('shop')}>🏪 الكل للمحل</Button>
                <Button size="sm" variant="outline" onClick={() => allTo('one')}>عبوة واحدة للمحل والباقي للمخزن</Button>
                {owner && priceChanges.length > 0 && (
                  <Button size="sm" className="ms-auto" onClick={applyAllSuggestions} data-apply-all>
                    🏷 طبّق الأسعار المقترحة ({priceChanges.length})
                  </Button>
                )}
              </div>
              {d.lines.map((l, idx) =>
                !l.productId ? (
                  <UnmatchedCard key={l.key} l={l} idx={idx} onPick={(p) => chooseProduct(l, pmap.get(p.id) ?? { id: p.id, name: p.name, packages: [] })} onSearch={() => setChoose(l)} onRemove={() => set({ lines: d.lines.filter((x) => x.key !== l.key) })} />
                ) : (
                  <LineCard
                    key={l.key}
                    l={l}
                    idx={idx}
                    owner={owner}
                    product={pmap.get(l.productId)}
                    sizes={sizeOptions(l)}
                    suggestion={owner ? suggestFor(l) : null}
                    onChange={(patch) => setLine(l.key, patch)}
                    onUnit={(v) => changeUnit(l, v)}
                    onWhSize={(v) => changeWhSize(l, v)}
                    onReplace={() => setChoose(l)}
                    onRemove={() => set({ lines: d.lines.filter((x) => x.key !== l.key) })}
                  />
                ),
              )}
            </>
          )}
        </div>
        <Card title={owner ? 'بيانات الفاتورة' : 'بيانات الاستلام'} className="self-start lg:sticky lg:top-4">
          <div className="p-4 space-y-3">
            <Field label="المورد" required>
              <Select value={d.supplierId} onChange={(e) => set({ supplierId: e.target.value })} aria-label="المورد">
                <option value="">اختر المورد</option>
                {suppliers?.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            {!d.supplierId && can('suppliers.manage') && (
              <div className="flex gap-2">
                <Input value={newSup} onChange={(e) => setNewSup(e.target.value)} placeholder="أو مورد جديد" />
                <Button size="sm" variant="outline" disabled={newSup.trim().length < 2} onClick={addSupplier}>إضافة</Button>
              </div>
            )}
            {!d.supplierId && !can('suppliers.manage') && newSup && <div className="text-xs text-amber-700">اسم المورد في الورقة: «{newSup}» — لو مش موجود قول للمالك يضيفه</div>}
            <Field label="رقم فاتورة المورد"><Input value={d.invoiceNumber} onChange={(e) => set({ invoiceNumber: e.target.value })} dir="ltr" /></Field>
            {d.lines.length > 0 && (
              <div className="rounded-lg border border-gray-100 p-2 text-sm space-y-1">
                <div className="flex justify-between"><LocBadge loc="WAREHOUSE">🏬 للمخزن</LocBadge><b className="num">{qty(d.lines.reduce((a, l) => a + whPieces(l), 0))} قطعة</b></div>
                <div className="flex justify-between"><LocBadge loc="SHOP">🏪 للمحل</LocBadge><b className="num">{qty(d.lines.reduce((a, l) => a + shopPieces(l), 0))} قطعة</b></div>
              </div>
            )}
            {owner && (
              <>
                <div className="flex justify-between text-sm"><span>مجموع الأصناف</span><Money v={gross} /></div>
                <Field label="خصم المورد" hint="بيتوزع على تكلفة الأصناف"><Input type="number" min="0" step="0.01" value={d.discount} onChange={(e) => set({ discount: e.target.value })} placeholder="0" /></Field>
                <div className="rounded-lg bg-gray-50 p-3 flex justify-between text-lg font-bold"><span>الإجمالي</span><Money v={total} /></div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['cash', 'كاش كله'],
                      ['part', 'جزء'],
                      ['credit', 'آجل'],
                    ] as const
                  ).map(([k, t]) => (
                    <button key={k} onClick={() => set({ pay: k })} className={cx('h-10 rounded-lg border-2 text-sm font-bold cursor-pointer', d.pay === k ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-gray-200')}>
                      {t}
                    </button>
                  ))}
                </div>
                {d.pay === 'part' && <Field label="المدفوع الآن"><Input type="number" min="0" step="0.01" value={d.paid} onChange={(e) => set({ paid: e.target.value })} /></Field>}
                {paid > 0 && (
                  <Field label="من">
                    <Select value={d.methodId} onChange={(e) => set({ methodId: e.target.value })}>{methods?.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.cashbox.name})</option>)}</Select>
                  </Field>
                )}
                <div className="flex justify-between"><span>الباقي للمورد</span><Money v={total - paid} className="font-bold text-red-600" /></div>
              </>
            )}
            <Field label="ملاحظات"><Textarea value={d.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
            <ErrorBox>{err}</ErrorBox>
            {owner ? (
              <>
                <Button className="w-full" size="lg" loading={busy} onClick={() => save(true)} data-receive>✔ تأكيد الاستلام</Button>
                <Button className="w-full" variant="outline" loading={busy} onClick={() => save(false)}>{review ? 'حفظ وأكمل بعدين' : 'حفظ كمسودة (البضاعة لم تصل بعد)'}</Button>
              </>
            ) : (
              <Button className="w-full" size="lg" loading={busy} onClick={() => save(false)} data-send-review>📤 إرسال للمالك</Button>
            )}
            {!id && d.lines.length > 0 && <Button className="w-full" variant="ghost" onClick={() => setD(newPDraft())}>مسح والبدء من جديد</Button>}
          </div>
        </Card>
      </div>
      {choose && <ChooseProduct line={choose} products={products ?? []} canCreate={can('products.manage')} onClose={() => setChoose(null)} onPick={(p) => chooseProduct(choose, p)} onCreated={reloadProducts} />}
    </>
  );
}

function Num({ label, children, help }: { label: ReactNode; children: ReactNode; help?: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-bold text-gray-500 mb-0.5">
        {label} {help && <Help>{help}</Help>}
      </span>
      {children}
    </label>
  );
}

/** كارت صنف واحد: مفصل وبسيط للعامل */
function LineCard({ l, idx, owner, product, sizes, suggestion, onChange, onUnit, onWhSize, onReplace, onRemove }: {
  l: PLine; idx: number; owner: boolean; product: any; sizes: [number, string][]; suggestion: number | null;
  onChange: (p: Partial<PLine>) => void; onUnit: (v: string) => void; onWhSize: (v: string) => void; onReplace: () => void; onRemove: () => void;
}) {
  const pieces = linePieces(l);
  const pc = pieceCost(l);
  const sell = Number(l.newSell) > 0 ? Number(l.newSell) : l.sellingPrice;
  const profit = sell - pc;
  const loss = owner && pc > 0 && sell > 0 && pc >= sell;
  const last = l.lastPieceCost ?? product?.purchasePrice ?? null;
  const jump = owner && !!last && pc > 0 && Math.abs(pc - last) / last > 0.2;
  const mx = maxWh(l);
  const whOpts = new Map<number, string>(sizes);
  if (!whOpts.has(l.whSize) && l.whSize > 1) whOpts.set(l.whSize, 'عبوة');
  const lineTotal = (Number(l.quantity) || 0) * (Number(l.unitCost) || 0);
  return (
    <div className={cx('rounded-2xl border-2 bg-white shadow-sm', l.issues?.length || loss ? 'border-amber-300' : 'border-gray-200')} data-line={l.productId}>
      {/* العنوان */}
      <div className="flex items-start gap-2 px-4 pt-3">
        <span className="w-7 h-7 rounded-full bg-gray-800 text-white text-sm font-bold flex items-center justify-center shrink-0">{idx + 1}</span>
        <div className="flex-1 min-w-0">
          <div className="text-lg font-extrabold leading-7">📦 {l.name}</div>
          {(l.rawName || l.rawQty) && (
            <div className="text-sm text-gray-600 bg-gray-50 rounded-lg px-2 py-1 mt-1 inline-block" data-raw>
              📄 في الورقة: {l.rawName && <b>«{l.rawName}»</b>} {l.rawQty && <span className="num">— {l.rawQty}</span>}
            </div>
          )}
        </div>
        <button className="text-xs text-sky-700 font-bold cursor-pointer px-2 py-1" onClick={onReplace}>تغيير المنتج</button>
        <button className="text-gray-400 hover:text-red-600 cursor-pointer text-lg px-1" onClick={onRemove} aria-label="حذف">✕</button>
      </div>

      {/* الكمية والسعر */}
      <div className="px-4 pt-3 grid grid-cols-2 md:grid-cols-4 gap-3 items-end">
        <Num label="🔢 الوحدة" help="زي ما المندوب كاتبها: قطعة، أو كرتونة/دستة بحجمها. لو الحجم مش موجود اختار «حجم تاني…».">
          <Select value={l.packSize ? String(l.packSize) : ''} onChange={(e) => onUnit(e.target.value)} aria-label="الوحدة">
            <option value="">قطعة</option>
            {sizes.map(([z, n]) => <option key={z} value={z}>{n} ({z} قطعة)</option>)}
            <option value="custom">حجم تاني…</option>
          </Select>
        </Num>
        <Num label={l.packSize ? `العدد (${l.packName})` : 'العدد (قطعة)'}>
          <Input type="number" min="0" step={l.packSize ? '1' : 'any'} value={l.quantity} onChange={(e) => { const n = { ...l, quantity: e.target.value }; onChange({ quantity: e.target.value, toWh: l.toWh === mx ? maxWh(n) : Math.min(l.toWh, maxWh(n)) }); }} aria-label="العدد" />
        </Num>
        {owner && (
          <Num label={l.packSize ? `سعر شراء ال${l.packName}` : 'سعر شراء القطعة'}>
            <Input type="number" min="0" step="0.01" value={l.unitCost} onChange={(e) => onChange({ unitCost: e.target.value })} aria-label="السعر" className={!(Number(l.unitCost) > 0) ? '!border-amber-400 !bg-amber-50' : ''} />
          </Num>
        )}
        <div className="rounded-xl bg-gray-50 px-3 py-1.5 text-sm">
          <div>= <b className="num text-base">{qty(pieces)}</b> قطعة</div>
          {owner && pc > 0 && <div className="text-gray-600">القطعة بـ <b className="num">{money(pc)}</b>{l.packSize ? '' : ''}</div>}
          {owner && lineTotal > 0 && <div className="text-gray-500 text-xs">إجمالي السطر <Money v={lineTotal} /></div>}
        </div>
      </div>

      {/* سعر البيع */}
      {owner && (
        <div className="mx-4 mt-3 rounded-xl bg-emerald-50/70 border border-emerald-100 px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-2" data-sell>
          <span className="font-bold text-emerald-900">💰 سعر بيع القطعة</span>
          <span className="text-sm text-gray-600">الحالي <b className="num">{l.sellingPrice > 0 ? money(l.sellingPrice) : '—'}</b></span>
          <Input type="number" min="0" step="1" value={l.newSell} placeholder={l.sellingPrice ? String(l.sellingPrice) : 'سعر البيع'} onChange={(e) => onChange({ newSell: e.target.value })} className="!w-28 !bg-white" aria-label="سعر البيع الجديد" />
          {suggestion != null && suggestion !== sell && (
            <button className="rounded-lg bg-emerald-600 text-white text-sm font-bold px-3 py-1.5 cursor-pointer hover:bg-emerald-700" onClick={() => onChange({ newSell: String(suggestion) })} data-use-suggestion>
              المقترح {money(suggestion)} ✓
            </button>
          )}
          {suggestion != null && suggestion === sell && <span className="text-xs text-emerald-700">✔ مناسب للتكلفة</span>}
          {pc > 0 && sell > 0 && (
            <span className={cx('text-sm font-bold', profit > 0 ? 'text-emerald-800' : 'text-red-600')}>
              مكسب القطعة {money(profit)} ({Math.round((profit / pc) * 100)}%)
            </span>
          )}
          {l.newSell && Number(l.newSell) !== l.sellingPrice && <span className="text-xs text-gray-500">هيتغير وقت الاستلام</span>}
        </div>
      )}

      {/* التوزيع */}
      <div className="mx-4 mt-3 grid md:grid-cols-2 gap-2">
        <div className="rounded-xl bg-blue-50 border border-blue-100 p-2" data-wh-box>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-blue-900">🏬 للمخزن</span>
            <div className="inline-flex items-center rounded-lg bg-white border border-blue-200 text-blue-800 font-bold">
              <button className="w-8 h-8 cursor-pointer disabled:opacity-30" disabled={l.toWh <= 0} onClick={() => onChange({ toWh: Math.max(0, l.toWh - 1) })} aria-label="أقل للمخزن">−</button>
              <input className="w-12 text-center num bg-transparent outline-none" value={l.toWh} onChange={(e) => onChange({ toWh: Math.max(0, Math.min(mx, Math.floor(Number(e.target.value) || 0))) })} aria-label="عدد للمخزن" data-wh />
              <button className="w-8 h-8 cursor-pointer disabled:opacity-30" disabled={l.toWh >= mx} onClick={() => onChange({ toWh: Math.min(mx, l.toWh + 1) })} aria-label="أكتر للمخزن">+</button>
            </div>
            <Select value={String(l.whSize)} onChange={(e) => onWhSize(e.target.value)} className="!w-auto !h-8 !text-sm !py-0" aria-label="يتشال كـ">
              {[...whOpts.entries()].map(([z, n]) => <option key={z} value={z}>{n} ({z} قطعة)</option>)}
              <option value="1">قطع فكة</option>
              <option value="custom">عبوة تانية… (نص دستة مثلًا)</option>
            </Select>
          </div>
          <div className="text-xs text-blue-800 mt-1">
            {l.toWh > 0 ? <>= {qty(whPieces(l))} قطعة {l.whSize > 1 && !l.packSize && '(القطع اتجمعت عبوات)'}</> : 'ولا حاجة للمخزن'}
            {mx > 0 && l.toWh < mx && <button className="ms-2 underline cursor-pointer" onClick={() => onChange({ toWh: mx })}>الكل ({mx})</button>}
          </div>
        </div>
        <div className="rounded-xl bg-green-50 border border-green-100 p-2 flex items-center justify-between">
          <div>
            <span className="font-bold text-green-900">🏪 للمحل</span>
            <div className="text-lg font-extrabold text-green-800 num" data-shop>{qty(shopPieces(l))} قطعة</div>
          </div>
          {l.toWh > 0 && <button className="text-xs underline text-green-800 cursor-pointer" onClick={() => onChange({ toWh: 0 })}>الكل للمحل</button>}
        </div>
      </div>

      {/* تنبيهات */}
      <div className="px-4 pb-3 pt-2 space-y-0.5 text-sm">
        {loss && <div className="text-red-600 font-bold">🔴 تكلفة القطعة {money(pc)} أعلى من سعر البيع {money(sell)} — هتخسر</div>}
        {!loss && jump && <div className="text-amber-700 font-bold">🟡 سعر الشراء اتغير {Math.round(((pc - last!) / last!) * 100)}% عن آخر مرة ({money(last!)} للقطعة)</div>}
        {(l.issues ?? []).filter((x) => !x.includes('اتغير') && !x.includes('أعلى من سعر')).map((x, i) => <div key={i} className="text-amber-800">⚠ {x}</div>)}
      </div>
    </div>
  );
}

function UnmatchedCard({ l, idx, onPick, onSearch, onRemove }: { l: PLine; idx: number; onPick: (s: { id: number; name: string }) => void; onSearch: () => void; onRemove: () => void }) {
  return (
    <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4" data-unmatched>
      <div className="flex items-start gap-2">
        <span className="w-7 h-7 rounded-full bg-amber-500 text-white text-sm font-bold flex items-center justify-center shrink-0">{idx + 1}</span>
        <div className="flex-1">
          <div className="text-sm text-gray-700">📄 في الورقة: <b className="text-base">«{l.rawName}»</b> {l.rawQty && <span className="num">— {l.rawQty}</span>}</div>
          <div className="text-amber-900 font-bold mt-2">❓ ده أنهي منتج عندك؟</div>
          <div className="flex flex-wrap gap-2 mt-1">
            {(l.suggestions ?? []).map((s) => (
              <Button key={s.id} size="sm" variant="outline" onClick={() => onPick(s)} data-suggest={s.id}>
                {s.name}
              </Button>
            ))}
            <Button size="sm" variant="ghost" onClick={onSearch}>🔍 بحث / منتج جديد</Button>
          </div>
        </div>
        <button className="text-gray-400 hover:text-red-600 cursor-pointer text-lg px-1" onClick={onRemove} aria-label="حذف">✕</button>
      </div>
    </div>
  );
}

/** ربط سطر من الصورة بمنتج: بحث، أو إنشاء منتج جديد بالاسم ده بسرعة */
function ChooseProduct({ line, products, canCreate, onClose, onPick, onCreated }: { line: PLine; products: any[]; canCreate: boolean; onClose: () => void; onPick: (p: any) => void; onCreated: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState(line.rawName ?? line.name ?? '');
  const [price, setPrice] = useState('');
  const list = products.filter((p) => matches(q, p.name, p.sku)).slice(0, 12);
  const create = async () => {
    try {
      const r = await post<{ id: number }>('/products', { name: q.trim(), sellingPrice: Number(price), purchasePrice: 0 });
      onCreated();
      onPick(await get<any>(`/products/${r.id}`));
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <Modal open onClose={onClose} title={`اختار المنتج لـ «${line.rawName ?? line.name}»`}>
      <div className="space-y-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} autoFocus placeholder="اسم المنتج" />
        <div className="max-h-72 overflow-y-auto divide-y divide-gray-100">
          {list.map((p) => (
            <button key={p.id} onClick={() => onPick(p)} className="w-full text-start px-2 py-2 hover:bg-brand-50 flex justify-between cursor-pointer">
              <span>{p.name}</span>
              <span className="text-xs text-gray-500">{money(p.sellingPrice)}</span>
            </button>
          ))}
          {!list.length && <div className="text-sm text-gray-500 p-2">لا توجد منتجات بالاسم ده</div>}
        </div>
        {canCreate && q.trim().length >= 2 && (
          <div className="rounded-lg border border-dashed border-gray-300 p-3 flex gap-2 items-end">
            <Field label={`➕ منتج جديد «${q.trim()}» — سعر بيع القطعة`} className="flex-1"><Input type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
            <Button onClick={create} disabled={!(Number(price) > 0)}>إضافة</Button>
          </div>
        )}
        {!canCreate && <div className="text-xs text-gray-500">لو المنتج مش موجود، قول للمالك يضيفه.</div>}
      </div>
    </Modal>
  );
}

function PurchaseDetail({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const prompt = usePrompt();
  const nav = useNavigate();
  const { data: p, reload } = useFetch<any>(`/purchases/${id}`);
  const { data: methods } = useFetch<any[]>('/payment-methods');
  const [returning, setReturning] = useState(false);
  const [paying, setPaying] = useState(false);
  const refresh = () => (reload(), onChanged());

  const receive = async () => {
    if ((await prompt({ title: 'تأكيد استلام البضاعة', message: `سيزيد المخزون وتُسجّل مديونية المورد${p.plannedPaid > 0 ? ` ويُدفع ${money(p.plannedPaid)}` : ''}.`, confirmText: 'تأكيد الاستلام' })) === null) return;
    try {
      await post(`/purchases/${id}/receive`, {});
      toast.ok('تم الاستلام');
      refresh();
    } catch (e) {
      toast.err(e);
    }
  };
  const cancel = async () => {
    if ((await prompt({ title: 'إلغاء المسودة؟', danger: true, confirmText: 'إلغاء' })) === null) return;
    await post(`/purchases/${id}/cancel`).then(refresh).catch(toast.err);
  };
  const retTotal = p?.returns?.reduce((a: number, r: any) => a + r.total, 0) ?? 0;

  return (
    <Modal open onClose={onClose} size="lg" title={p ? `فاتورة شراء ${p.internalNumber}` : ''}
      footer={p && (
        <>
          {p.status === 'REVIEW' && <><Button variant="ghost" className="text-red-600" onClick={cancel}>رفض / إلغاء</Button><Button onClick={() => nav(`/purchases/${id}/edit`)}>اكتب الأسعار وأكد</Button></>}
          {p.status === 'DRAFT' && <><Button variant="ghost" className="text-red-600" onClick={cancel}>إلغاء المسودة</Button><Button variant="outline" onClick={() => nav(`/purchases/${id}/edit`)}>تعديل</Button><Button onClick={receive}>تأكيد الاستلام</Button></>}
          {p.status === 'RECEIVED' && <><Button variant="outline" onClick={() => setReturning(true)}>↩ مرتجع للمورد</Button><Button onClick={() => setPaying(true)}>سداد دفعة</Button></>}
        </>
      )}>
      {!p ? <Spinner /> : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div><div className="text-gray-500 text-xs">المورد</div><b>{p.supplier.name}</b></div>
            <div><div className="text-gray-500 text-xs">فاتورة المورد</div><b className="num">{p.invoiceNumber ?? '—'}</b></div>
            <div><div className="text-gray-500 text-xs">أنشأها</div><b>{p.userName}</b> <span className="text-xs text-gray-500">{fdt(p.createdAt)}</span></div>
            <div><div className="text-gray-500 text-xs">الحالة</div><Badge tone={ST[p.status][1]}>{ST[p.status][0]}</Badge>{p.receivedAt && <div className="text-xs text-gray-500">استلمها {p.receivedByName} {fdt(p.receivedAt)}</div>}</div>
          </div>
          <table className="tbl">
            <thead><tr><th>المنتج</th><th>الكمية</th><th>السعر</th><th>التوزيع</th><th>الإجمالي</th><th>مرتجع</th></tr></thead>
            <tbody>
              {p.items.map((i: any) => (
                <tr key={i.id}>
                  <td>{i.product.name}</td>
                  <td className="num">{i.packSize ? <>{qty(i.packs)} {i.packName} ({qty(i.packSize)}) <span className="text-xs text-gray-400">= {qty(i.quantity)} قطعة</span></> : qty(i.quantity)}</td>
                  <td><Money v={i.packSize ? i.lineTotal / (i.packs || 1) : i.unitCost} cur={false} /></td>
                  <td className="whitespace-nowrap">
                    {i.toWarehousePacks > 0 && <LocBadge loc="WAREHOUSE" className="me-1">{qty(i.toWarehousePacks)} {(i.whPackSize ?? i.packSize) === 1 ? 'قطعة فكة' : (i.whPackSize ?? i.packSize) === i.packSize ? i.packName : `عبوة ${i.whPackSize}`}</LocBadge>}
                    {i.quantity - i.toWarehousePacks * (i.whPackSize ?? i.packSize ?? 0) > 0.0005 && <LocBadge loc="SHOP">{qty(i.quantity - i.toWarehousePacks * (i.whPackSize ?? i.packSize ?? 0))} قطعة</LocBadge>}
                  </td>
                  <td><Money v={i.lineTotal} /></td>
                  <td className="num">{i.returnedQty ? qty(i.returnedQty) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap gap-6 justify-end text-sm">
            {p.scan && Array.from({ length: p.scan.pages }, (_, k) => <a key={k} href={`/api/invoice-scans/${p.scan.id}/page/${k}`} target="_blank" rel="noreferrer" className="text-sky-700 font-bold">👁 الورقة الأصلية{p.scan.pages > 1 ? ` ${k + 1}` : ''}</a>)}
            {p.discount > 0 && <span>خصم المورد: <Money v={p.discount} /></span>}
            <span>الإجمالي: <Money v={p.total} className="font-bold" /></span>
            <span>المدفوع: <Money v={p.paid} className="font-bold" /></span>
            {retTotal > 0 && <span>مرتجعات: <Money v={retTotal} className="font-bold" /></span>}
            {p.status === 'DRAFT' && p.plannedPaid > 0 && <span>سيُدفع عند الاستلام: <Money v={p.plannedPaid} /></span>}
          </div>
          {p.returns.length > 0 && (
            <div className="text-sm text-gray-600">
              {p.returns.map((r: any) => <div key={r.id}>{r.returnNumber} — {r.reason} — {r.refundMethod === 'CASH' ? 'استرداد نقدي' : 'خصم من المستحق'} — <Money v={r.total} /></div>)}
            </div>
          )}
        </div>
      )}
      {returning && p && <PurchaseReturn p={p} methods={methods ?? []} onClose={() => setReturning(false)} onDone={() => (setReturning(false), refresh())} />}
      {paying && p && <SupplierPay supplierId={p.supplierId} purchaseId={p.id} onClose={() => setPaying(false)} onDone={() => (setPaying(false), refresh())} />}
    </Modal>
  );
}

function PurchaseReturn({ p, methods, onClose, onDone }: { p: any; methods: any[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState<Record<number, string>>({});
  const [reason, setReason] = useState('');
  const [rm, setRm] = useState<'CREDIT' | 'CASH'>('CREDIT');
  const [methodId, setMethodId] = useState('');
  const [err, setErr] = useState('');
  const items = p.items.filter((i: any) => i.quantity > i.returnedQty);
  const total = items.reduce((a: number, i: any) => a + (Number(q[i.id]) || 0) * i.unitCost, 0);
  const submit = async () => {
    try {
      const lines = items.filter((i: any) => Number(q[i.id]) > 0).map((i: any) => ({ purchaseItemId: i.id, quantity: Number(q[i.id]) }));
      const r = await post(`/purchases/${p.id}/returns`, { items: lines, reason, refundMethod: rm, paymentMethodId: methodId ? Number(methodId) : undefined });
      toast.ok(`تم تسجيل المرتجع ${r.returnNumber}`);
      onDone();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal open onClose={onClose} title="مرتجع مشتريات للمورد" footer={<Button onClick={submit} disabled={!(total > 0) || reason.trim().length < 3}>تسجيل</Button>}>
      <div className="space-y-3">
        <table className="tbl">
          <thead><tr><th>المنتج</th><th>المتاح</th><th>الكمية</th></tr></thead>
          <tbody>{items.map((i: any) => <tr key={i.id}><td>{i.product.name}</td><td className="num">{qty(i.quantity - i.returnedQty)}</td><td><Input type="number" min="0" step="any" value={q[i.id] ?? ''} onChange={(e) => setQ({ ...q, [i.id]: e.target.value })} className="!w-24" /></td></tr>)}</tbody>
        </table>
        <Field label="المعالجة">
          <Select value={rm} onChange={(e) => setRm(e.target.value as any)}>
            <option value="CREDIT">خصم من مستحقات المورد</option>
            <option value="CASH">استرداد المبلغ نقدًا من المورد</option>
          </Select>
        </Field>
        {rm === 'CASH' && <Field label="إلى"><Select value={methodId} onChange={(e) => setMethodId(e.target.value)}><option value="">نقدي</option>{methods.filter((m) => m.code !== 'cash').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>}
        <Field label="السبب" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="font-bold">القيمة: <Money v={total} /></div>
        <ErrorBox>{err}</ErrorBox>
      </div>
    </Modal>
  );
}

export function SupplierPay({ supplierId, purchaseId, onClose, onDone }: { supplierId: number; purchaseId?: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: methods } = useFetch<any[]>('/payment-methods');
  const { data: st } = useFetch<any>(`/suppliers/${supplierId}/statement`);
  const [amount, setAmount] = useState('');
  const [methodId, setMethodId] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    if (methods && !methodId) setMethodId(String(methods.find((m) => m.code === 'cash')?.id ?? ''));
  }, [methods, methodId]);
  const submit = async () => {
    try {
      await post(`/suppliers/${supplierId}/payments`, { amount: Number(amount), paymentMethodId: Number(methodId), purchaseId, note });
      toast.ok('تم تسجيل السداد');
      onDone();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal open onClose={onClose} title="سداد للمورد" size="sm" footer={<Button onClick={submit} disabled={!(Number(amount) > 0)}>تسجيل السداد</Button>}>
      <div className="space-y-3">
        {st && <div className="rounded-lg bg-gray-50 p-3">المستحق للمورد «{st.supplier.name}»: <Money v={st.balance} className="font-bold text-red-600" /></div>}
        <Field label="المبلغ"><Input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
        <Field label="من"><Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>{methods?.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.cashbox.name})</option>)}</Select></Field>
        <Field label="ملاحظة"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <p className="text-xs text-gray-500">السداد يقلل المستحق ويخرج من الخزينة، ولا يُعد مصروفًا أو مشتريات جديدة.</p>
        <ErrorBox>{err}</ErrorBox>
      </div>
    </Modal>
  );
}
