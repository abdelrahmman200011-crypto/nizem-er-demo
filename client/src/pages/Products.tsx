import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { post, put, del, uploadProductImage, IMAGE_TYPES, MAX_IMAGE_MB } from '../api';
import { useAuth } from '../auth';
import { FirstTip, Help, Loc, LOC, LocBadge, LocTabs, packName, packsText, STATUS, useStoredLoc } from '../loc';
import { CategoryBadge, CATEGORY_PALETTE, cx, ProductImage, Badge, Button, Card, Check, Empty, ErrorBox, ExportButtons, Field, fdate, fdt, Input, Modal, Money, money, PageHeader, qty, Select, Spinner, Tabs, Textarea, useFetch, usePrompt, useToast } from '../ui';
import { matches } from '../search';

export const MOVE_AR: Record<string, string> = { OPENING: 'رصيد افتتاحي', PURCHASE: 'مشتريات', PURCHASE_RETURN: 'مرتجع مشتريات', SALE: 'بيع', SALE_RETURN: 'مرتجع مبيعات', SALE_CANCEL: 'إلغاء بيع', ADJUSTMENT: 'تسوية', COUNT: 'جرد', TRANSFER_IN: 'نقل (وارد)', TRANSFER_OUT: 'نقل (صادر)' };
export const LOC_AR: Record<string, string> = { SHOP: 'المحل', WAREHOUSE: 'المخزن' };

/** رصيد المخزن كنص: «3 كرتونة (24) + 2 كرتونة (12)» */
export function warehouseText(p: any) {
  const w = (p.warehouse ?? []).filter((x: any) => x.packs);
  if (!w.length) return '';
  return w.map((x: any) => (x.packSize === 1 ? `${qty(x.packs)} قطعة فكة` : `${qty(x.packs)} كرتونة (${qty(x.packSize)})`)).join(' + ');
}

export default function Products() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'products' | 'categories'>('products');
  return (
    <>
      <PageHeader title="المنتجات والمخزون" sub="الرصيد يتغير فقط من خلال حركات موثقة: مشتريات، بيع، مرتجع، تسوية، جرد" actions={can('inventory.adjust') ? <Link to="/opening-stock"><Button variant="outline">📝 الرصيد الأول</Button></Link> : undefined} />
      <Tabs tabs={[{ key: 'products', label: 'المنتجات' }, { key: 'categories', label: 'التصنيفات', hidden: !can('products.manage') }]} value={tab} onChange={setTab} />
      {tab === 'products' ? <ProductList /> : <Categories />}
    </>
  );
}

function ProductList() {
  const { can, user } = useAuth();
  const [sp] = useSearchParams();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState('active');
  const [filter, setFilter] = useState<'all' | 'low' | 'out'>(sp.get('filter') === 'low' ? 'low' : 'all');
  const showCost = can('products.view_cost');
  const showAll = !!user?.isOwner || showCost;
  const [loc, setLoc] = useStoredLoc(`nizem.invTab.${user?.id}`, showAll ? 'ALL' : 'SHOP');
  const tab: Loc = !showAll && loc === 'ALL' ? 'SHOP' : loc;
  const { data, loading, reload } = useFetch<any[]>(`/products?status=${status}`);
  const { data: cats } = useFetch<any[]>('/categories');
  const [edit, setEdit] = useState<any | null>(null);
  const [adjust, setAdjust] = useState<any | null>(null);
  const [moves, setMoves] = useState<any | null>(null);
  const [transfer, setTransfer] = useState<any | null>(null);
  const canMove = can('inventory.transfer', 'inventory.adjust');

  const whPacks = (p: any) => (p.warehouse ?? []).reduce((a: number, w: any) => a + Math.max(0, w.packs), 0);
  const inWarehouseTab = (p: any) => p.packages?.length > 0 || whPacks(p) > 0;
  const shopLow = (p: any) => p.lowStock && p.shopQty > 0;
  const shopOut = (p: any) => p.shopQty <= 0;
  const whLow = (p: any) => p.warehouseMinPacks > 0 && whPacks(p) <= p.warehouseMinPacks;

  const base = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data ?? []).filter((p) => (!cat || String(p.categoryId) === cat) && (!t || (p.barcode ?? '') === t || matches(t, p.name, p.sku, p.barcode)));
  }, [data, q, cat]);
  const rows = useMemo(() => {
    let r = tab === 'WAREHOUSE' ? base.filter(inWarehouseTab) : base;
    if (filter === 'low') r = r.filter((p) => (tab === 'WAREHOUSE' ? whLow(p) : shopLow(p)));
    if (filter === 'out') r = r.filter((p) => (tab === 'WAREHOUSE' ? whPacks(p) <= 0 : shopOut(p)));
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, tab, filter]);

  const all = data ?? [];
  const counts = { SHOP: all.length, WAREHOUSE: all.filter(inWarehouseTab).length };
  const cost = (n: number, p: any) => Math.max(0, n) * (p.avgCost ?? 0);
  const sum = {
    shopLow: all.filter(shopLow).length,
    shopOut: all.filter(shopOut).length,
    shopValue: all.reduce((a, p) => a + cost(p.shopQty, p), 0),
    whPacks: all.reduce((a, p) => a + whPacks(p), 0),
    whLow: all.filter(whLow).length,
    whValue: all.reduce((a, p) => a + cost(p.warehouseQty ?? 0, p), 0),
  };
  const L = LOC[tab];

  const shopBadge = (p: any) => (
    <LocBadge loc="SHOP" status={shopOut(p) ? 'out' : shopLow(p) ? 'low' : undefined}>
      {shopOut(p) ? 'خلص' : `${qty(p.shopQty)} ${p.unitName}${shopLow(p) ? ' · ناقص' : ''}`}
    </LocBadge>
  );
  const moveBtn = (p: any, strong: boolean) =>
    canMove && whPacks(p) > 0 ? (
      <Button size="sm" variant={strong ? 'primary' : 'ghost'} className={strong ? '!bg-blue-600 hover:!bg-blue-700' : ''} onClick={() => setTransfer(p)}>
        ⇄ {strong ? 'انقل للمحل' : 'انقل'}
      </Button>
    ) : null;
  const actions = (p: any) => (
    <td className="whitespace-nowrap">
      {can('products.manage') && <Button size="sm" variant="ghost" onClick={() => setEdit(p)}>تعديل</Button>}
      {can('inventory.adjust') && <Button size="sm" variant="ghost" onClick={() => setAdjust(p)}>تسوية</Button>}
      {can('inventory.view') && <Button size="sm" variant="ghost" onClick={() => setMoves(p)}>الحركة</Button>}
    </td>
  );
  const nameCell = (p: any) => (
    <td>
      <div className="flex items-center gap-3">
        <ProductImage path={p.imagePath} color={p.categoryColor} className="w-11 h-11 rounded-lg border border-gray-100 bg-white shrink-0" iconSize={26} />
        <div>
          <div className="font-semibold">{p.name}</div>
          <div className="text-xs text-gray-400 num">{p.sku}{p.barcode ? ` · ${p.barcode}` : ''}</div>
          {!p.isActive && <Badge tone="red">موقوف</Badge>}
          {p.expiryDate && <span className="text-xs text-gray-500"> صلاحية {fdate(p.expiryDate)}</span>}
        </div>
      </div>
    </td>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-4 text-sm text-gray-600 mb-3" data-legend>
        <span><LocBadge loc="SHOP" className="!py-0.5" /> بالقطعة — اللي على الرفوف وبيتباع</span>
        <span><LocBadge loc="WAREHOUSE" className="!py-0.5" /> بالكرتونة المقفولة</span>
        <span className={cx('rounded-lg px-2 py-0.5 font-bold', STATUS.low)}>ناقص</span>
        <span className={cx('rounded-lg px-2 py-0.5 font-bold', STATUS.out)}>خلص</span>
        <Help>
          <b>المحل</b>: البضاعة اللي على الرفوف وبتتباع بالقطعة. <b>المخزن</b>: كراتين مقفولة. لما المحل يقل، انقل كرتونة من المخزن — الكرتونة بتتفتح قطع في المحل.
        </Help>
      </div>
      <LocTabs value={tab} onChange={(l) => (setLoc(l), setFilter('all'))} counts={{ SHOP: counts.SHOP, WAREHOUSE: counts.WAREHOUSE }} showAll={showAll} />
      <div className={cx('bg-white rounded-b-2xl rounded-se-2xl border-2 p-4', L.border)} data-loc-panel={tab}>
        {tab === 'SHOP' && <FirstTip id="inv.shop"><b>المحل</b> = البضاعة اللي على الرفوف بالقطعة. لما منتج يقل، انقله من المخزن بزرار «انقل».</FirstTip>}
        {tab === 'WAREHOUSE' && <FirstTip id="inv.wh" tone="blue"><b>المخزن</b> = الكراتين المقفولة. الكرتونة لما تتنقل للمحل بتتفتح قطع. الحجم بين القوسين = عدد القطع في الكرتونة.</FirstTip>}

        {tab !== 'ALL' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            {tab === 'SHOP' ? (
              <>
                <SumCard tone="bg-green-50 text-green-800" label="منتجات في المحل" v={counts.SHOP} onClick={() => setFilter('all')} on={filter === 'all'} />
                <SumCard tone="bg-orange-50 text-orange-800" label="ناقص" v={sum.shopLow} onClick={() => setFilter('low')} on={filter === 'low'} />
                <SumCard tone="bg-red-50 text-red-800" label="خلص" v={sum.shopOut} onClick={() => setFilter('out')} on={filter === 'out'} />
                {showCost && <SumCard tone="bg-gray-50 text-gray-800" label="قيمة المحل بالتكلفة" v={<Money v={sum.shopValue} />} />}
              </>
            ) : (
              <>
                <SumCard tone="bg-blue-50 text-blue-800" label="منتجات في المخزن" v={counts.WAREHOUSE} onClick={() => setFilter('all')} on={filter === 'all'} />
                <SumCard tone="bg-blue-50 text-blue-800" label="إجمالي الكراتين" v={qty(sum.whPacks)} />
                <SumCard tone="bg-orange-50 text-orange-800" label="المخزن ناقص" v={sum.whLow} onClick={() => setFilter('low')} on={filter === 'low'} />
                {showCost && <SumCard tone="bg-gray-50 text-gray-800" label="قيمة المخزن بالتكلفة" v={<Money v={sum.whValue} />} />}
              </>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-2 items-center justify-between mb-3">
          <div className="flex flex-wrap gap-2 items-center">
            <Input placeholder="بحث بالاسم أو الكود أو الباركود" data-search value={q} onChange={(e) => setQ(e.target.value)} className="!w-64" />
            <Select value={cat} onChange={(e) => setCat(e.target.value)} className="!w-44">
              <option value="">كل التصنيفات</option>
              {cats?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="!w-32">
              <option value="active">النشطة</option>
              <option value="inactive">الموقوفة</option>
              <option value="all">الكل</option>
            </Select>
            {filter !== 'all' && <Button size="sm" variant="ghost" onClick={() => setFilter('all')}>✕ إلغاء فلتر «{filter === 'low' ? 'ناقص' : 'خلص'}»</Button>}
          </div>
          <div className="flex gap-2">
            <ExportButtons
              filename="products"
              rows={rows}
              columns={[
                { key: 'sku', label: 'الكود' }, { key: 'barcode', label: 'الباركود' }, { key: 'name', label: 'المنتج' }, { key: 'categoryName', label: 'التصنيف' },
                ...(showCost ? [{ key: 'avgCost', label: 'متوسط التكلفة' }, { key: 'purchasePrice', label: 'آخر سعر شراء' }] : []),
                { key: 'sellingPrice', label: 'سعر البيع' }, { key: 'shopQty', label: 'المحل (قطعة)' }, { key: 'warehouseQty', label: 'المخزن (قطعة)' }, { key: 'stockQty', label: 'الإجمالي' }, { key: 'minStock', label: 'الحد الأدنى للمحل' },
              ]}
            />
            {can('products.manage') && <Button onClick={() => setEdit({})}>+ منتج جديد</Button>}
          </div>
        </div>

        {loading && !data ? <Spinner /> : rows.length === 0 ? <Empty>{tab === 'WAREHOUSE' ? 'مفيش منتجات ليها كرتونة — أضف «العبوات» من تعديل المنتج' : undefined}</Empty> : (
          <div className="overflow-x-auto">
            <table className="tbl">
              {tab === 'SHOP' && (
                <>
                  <thead><tr><th>المنتج</th><th>سعر القطعة</th><th>🏪 في المحل <Help>اللي على الرفوف بالقطعة. ده اللي الكاشير بيبيع منه.</Help></th><th>الحد الأدنى <Help>لما المحل يوصل للرقم ده أو أقل، المنتج يظهر «ناقص» ويوصلك تنبيه.</Help></th><th>في المخزن</th><th /><th /></tr></thead>
                  <tbody>
                    {rows.map((p) => (
                      <tr key={p.id} data-row={p.id}>
                        {nameCell(p)}
                        <td><Money v={p.sellingPrice} cur={false} className="font-semibold" /></td>
                        <td>{shopBadge(p)}</td>
                        <td className="num">{qty(p.minStock)}</td>
                        <td className="text-sm">{packsText(p.warehouse, p.packages) ? <span className="text-blue-800">{packsText(p.warehouse, p.packages)}</span> : <span className="text-gray-300">— فاضي</span>}</td>
                        <td className="whitespace-nowrap">{moveBtn(p, shopLow(p) || shopOut(p)) ?? (shopOut(p) ? <span className="text-red-700 text-sm font-bold">اطلب من المندوب</span> : null)}</td>
                        {actions(p)}
                      </tr>
                    ))}
                  </tbody>
                </>
              )}
              {tab === 'WAREHOUSE' && (
                <>
                  <thead><tr><th>المنتج</th><th>🏬 الكراتين <Help>عدد الكراتين المقفولة. الرقم بين القوسين = عدد القطع في الكرتونة (ممكن يختلف من مورد لمورد).</Help></th><th>= قطع</th><th>الحد الأدنى للمخزن</th><th>في المحل دلوقتي</th><th /><th /></tr></thead>
                  <tbody>
                    {rows.map((p) => (
                      <tr key={p.id} data-row={p.id}>
                        {nameCell(p)}
                        <td>
                          <div className="flex flex-wrap gap-1">
                            {(p.warehouse ?? []).filter((w: any) => w.packs).length ? (
                              (p.warehouse ?? []).filter((w: any) => w.packs).map((w: any) => (
                                <LocBadge key={w.packSize} loc="WAREHOUSE" status={whLow(p) ? 'low' : undefined}>
                                  {qty(w.packs)} {packName(p.packages, w.packSize)} ({qty(w.packSize)})
                                </LocBadge>
                              ))
                            ) : (
                              <LocBadge loc="WAREHOUSE" status="none">فاضي</LocBadge>
                            )}
                          </div>
                        </td>
                        <td className="num">{qty(p.warehouseQty ?? 0)}</td>
                        <td className="num">{p.warehouseMinPacks > 0 ? `${qty(p.warehouseMinPacks)} كرتونة` : '—'}</td>
                        <td className={cx('text-sm', shopOut(p) ? 'text-red-700 font-bold' : shopLow(p) ? 'text-orange-700 font-bold' : 'text-green-800')}>{shopOut(p) ? 'خلص' : `${qty(p.shopQty)} قطعة${shopLow(p) ? ' · ناقص' : ''}`}</td>
                        <td className="whitespace-nowrap">{moveBtn(p, shopLow(p) || shopOut(p))}</td>
                        {actions(p)}
                      </tr>
                    ))}
                  </tbody>
                </>
              )}
              {tab === 'ALL' && (
                <>
                  <thead><tr><th>المنتج</th><th>سعر البيع</th>{showCost && <th>التكلفة</th>}<th>🏪 المحل</th><th>🏬 المخزن</th><th>الإجمالي</th><th>التوزيع</th>{showCost && <th>القيمة</th>}<th /><th /></tr></thead>
                  <tbody>
                    {rows.map((p) => {
                      const total = Math.max(0, p.stockQty);
                      const shopPct = total > 0 ? (Math.max(0, p.shopQty) / total) * 100 : 0;
                      return (
                        <tr key={p.id} data-row={p.id}>
                          {nameCell(p)}
                          <td><Money v={p.sellingPrice} cur={false} /></td>
                          {showCost && <td><Money v={p.avgCost} cur={false} /></td>}
                          <td>{shopBadge(p)}</td>
                          <td>{packsText(p.warehouse, p.packages) ? <LocBadge loc="WAREHOUSE">{packsText(p.warehouse, p.packages)}</LocBadge> : <LocBadge loc="WAREHOUSE" status="none">—</LocBadge>}</td>
                          <td className="num font-bold">{qty(p.stockQty)}</td>
                          <td>
                            <div className="flex h-2 w-28 rounded overflow-hidden bg-gray-200" title={`المحل ${Math.round(shopPct)}% · المخزن ${Math.round(100 - shopPct)}%`}>
                              {total > 0 && <div className={shopLow(p) || shopOut(p) ? 'bg-orange-500' : 'bg-green-600'} style={{ width: `${shopPct}%` }} />}
                              {total > 0 && <div className="bg-blue-600" style={{ width: `${100 - shopPct}%` }} />}
                            </div>
                          </td>
                          {showCost && <td><Money v={p.stockValue} cur={false} /></td>}
                          <td className="whitespace-nowrap">{moveBtn(p, shopLow(p) || shopOut(p))}</td>
                          {actions(p)}
                        </tr>
                      );
                    })}
                  </tbody>
                  {showCost && (
                    <tfoot>
                      <tr>
                        <td colSpan={8}>إجمالي قيمة المخزون بالتكلفة (المحل <Money v={sum.shopValue} /> + المخزن <Money v={sum.whValue} />)</td>
                        <td><Money v={rows.reduce((a, p) => a + (p.stockValue ?? 0), 0)} /></td>
                        <td colSpan={2} />
                      </tr>
                    </tfoot>
                  )}
                </>
              )}
            </table>
          </div>
        )}
      </div>
      {edit && <ProductForm product={edit} cats={cats ?? []} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), reload())} />}
      {adjust && <AdjustModal product={adjust} onClose={() => setAdjust(null)} onSaved={() => (setAdjust(null), reload())} />}
      {moves && <MovementsModal product={moves} onClose={() => setMoves(null)} />}
      {transfer && <TransferModal product={transfer} onClose={() => setTransfer(null)} onSaved={() => (setTransfer(null), reload())} />}
    </div>
  );
}

function SumCard({ tone, label, v, onClick, on }: { tone: string; label: string; v: React.ReactNode; onClick?: () => void; on?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className={cx('rounded-xl p-3 text-start', tone, onClick && 'cursor-pointer hover:ring-2 ring-current/20', on && 'ring-2 ring-current/40')}>
      <div className="text-xs font-semibold">{label}</div>
      <div className="text-2xl font-extrabold num">{v}</div>
    </button>
  );
}

function ProductForm({ product, cats, onClose, onSaved }: { product: any; cats: any[]; onClose: () => void; onSaved: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data: units } = useFetch<any[]>('/units');
  const isNew = !product.id;
  const [f, setF] = useState<any>({
    name: product.name ?? '',
    sku: product.sku ?? '',
    barcode: product.barcode ?? '',
    categoryId: product.categoryId ?? '',
    unitId: product.unitId ?? '',
    purchasePrice: product.purchasePrice ?? '',
    sellingPrice: product.sellingPrice ?? '',
    wholesalePrice: product.wholesalePrice ?? '',
    minStock: product.minStock ?? 0,
    warehouseMinPacks: product.warehouseMinPacks ?? 0,
    expiryDate: product.expiryDate ? String(product.expiryDate).slice(0, 10) : '',
    isActive: product.isActive ?? true,
    notes: product.notes ?? '',
    openingQty: '',
    imagePath: (product.imagePath ?? null) as string | null,
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [packs, setPacks] = useState<any[]>(() => (product.packages ?? []).map((k: any) => ({ id: k.id, name: k.name, pieces: String(k.pieces), supplierId: k.supplierId ?? '', barcode: k.barcode ?? '', sellPrice: k.sellPrice ?? '' })));
  const packsChanged = JSON.stringify(packs) !== JSON.stringify((product.packages ?? []).map((k: any) => ({ id: k.id, name: k.name, pieces: String(k.pieces), supplierId: k.supplierId ?? '', barcode: k.barcode ?? '', sellPrice: k.sellPrice ?? '' })));
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const margin = Number(f.sellingPrice) > 0 && f.purchasePrice !== '' ? ((Number(f.sellingPrice) - Number(f.purchasePrice)) / Number(f.sellingPrice)) * 100 : null;

  const save = async () => {
    setErr('');
    if (Number(f.sellingPrice) < Number(f.purchasePrice) && !confirm('سعر البيع أقل من سعر الشراء. هل أنت متأكد؟')) return;
    setBusy(true);
    const body = {
      ...f,
      categoryId: f.categoryId || null,
      unitId: f.unitId || null,
      sku: f.sku || null,
      barcode: f.barcode || null,
      expiryDate: f.expiryDate || null,
      purchasePrice: Number(f.purchasePrice) || 0,
      sellingPrice: Number(f.sellingPrice) || 0,
      wholesalePrice: f.wholesalePrice === '' ? null : Number(f.wholesalePrice),
      minStock: Number(f.minStock) || 0,
      warehouseMinPacks: Number(f.warehouseMinPacks) || 0,
      openingQty: isNew && f.openingQty ? Number(f.openingQty) : undefined,
      imagePath: f.imagePath || null,
    };
    try {
      const id = isNew ? (await post<{ id: number }>('/products', body)).id : (await put(`/products/${product.id}`, body), product.id);
      if (packsChanged) {
        try {
          await put(`/products/${id}/packages`, {
            packages: packs
              .filter((k) => k.name.trim() || k.pieces)
              .map((k) => ({ id: k.id || undefined, name: k.name.trim(), pieces: Number(k.pieces), supplierId: k.supplierId ? Number(k.supplierId) : null, barcode: k.barcode.trim() || null, sellPrice: k.sellPrice === '' ? null : Number(k.sellPrice) })),
          });
        } catch (e: any) {
          // المنتج اتحفظ بالفعل — نبلغ بخطأ العبوات بس
          toast.err(`تم حفظ المنتج، لكن العبوات لم تُحفظ: ${e.message}`);
          if (isNew) onSaved();
          return;
        }
      }
      toast.ok(isNew ? 'تمت إضافة المنتج' : 'تم حفظ التعديلات');
      onSaved();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={isNew ? 'منتج جديد' : `تعديل: ${product.name}`} size="lg" footer={<><Button variant="secondary" onClick={onClose}>إلغاء</Button><Button onClick={save} loading={busy} disabled={f.name.trim().length < 2 || f.sellingPrice === ''}>حفظ</Button></>}>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Field label="اسم المنتج" required className="md:col-span-2"><Input autoFocus value={f.name} onChange={set('name')} /></Field>
        <Field label="التصنيف">
          <Select value={f.categoryId} onChange={set('categoryId')}>
            <option value="">بدون</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="كود المنتج" hint={isNew ? 'يُولَّد تلقائيًا إن تُرك فارغًا' : undefined}><Input value={f.sku} onChange={set('sku')} dir="ltr" /></Field>
        <Field label="الباركود (اختياري)" hint="امسحه بالقارئ هنا"><Input value={f.barcode} onChange={set('barcode')} dir="ltr" /></Field>
        <Field label="وحدة البيع">
          <Select value={f.unitId} onChange={set('unitId')}>
            <option value="">قطعة</option>
            {units?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </Field>
        {can('products.view_cost') && (
          <Field label="سعر الشراء" hint={!isNew ? 'آخر سعر شراء — لا يغيّر تكلفة الفواتير السابقة' : undefined}>
            <Input type="number" min="0" step="0.01" value={f.purchasePrice} onChange={set('purchasePrice')} />
          </Field>
        )}
        <Field label="سعر البيع" required hint={margin !== null ? `هامش الربح ${margin.toFixed(1)}%` : undefined}>
          <Input type="number" min="0" step="0.01" value={f.sellingPrice} onChange={set('sellingPrice')} />
        </Field>
        <Field label={<>سعر الجملة للقطعة <Help>للزباين اللي معلّم عليهم «زبون جملة» بس. لو فاضي بيتباع لهم بسعر البيع العادي.</Help></>} hint="اختياري — لزباين الجملة بس">
          <Input type="number" min="0" step="0.01" value={f.wholesalePrice} onChange={set('wholesalePrice')} placeholder="زي العادي" />
        </Field>
        <Field label={<>الحد الأدنى في المحل (بالقطعة) <Help>لما المحل يوصل للرقم ده أو أقل: لو المخزن فيه كراتين يقولك «انقل»، ولو فاضي يقولك «اطلب من المندوب».</Help></>} hint="ينبهك: انقل من المخزن أو اطلب من المندوب"><Input type="number" min="0" step="any" value={f.minStock} onChange={set('minStock')} /></Field>
        <Field label="الحد الأدنى في المخزن (بالكرتونة)" hint="0 = بدون تنبيه"><Input type="number" min="0" step="1" value={f.warehouseMinPacks} onChange={set('warehouseMinPacks')} /></Field>
        {isNew && (
          <Field label="الرصيد الافتتاحي" hint="الكمية الموجودة فعلًا الآن بسعر الشراء أعلاه — لا تُخصم من الخزينة">
            <Input type="number" min="0" step="any" value={f.openingQty} onChange={set('openingQty')} />
          </Field>
        )}
        {!isNew && (
          <Field label="الكمية الحالية" hint="تتغير عبر المشتريات والمبيعات والتسوية فقط">
            <Input value={`المحل ${qty(product.shopQty)}${warehouseText(product) ? ` · المخزن ${warehouseText(product)}` : ''}`} disabled />
          </Field>
        )}
        <Field label="تاريخ الصلاحية (اختياري)"><Input type="date" value={f.expiryDate} onChange={set('expiryDate')} /></Field>
        <Field label="ملاحظات" className="md:col-span-2"><Input value={f.notes} onChange={set('notes')} /></Field>
        <div className="flex items-end pb-2"><Check label="المنتج نشط ومتاح للبيع" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} /></div>
        <PackagesEditor value={packs} onChange={setPacks} piecePrice={Number(f.sellingPrice) || 0} />
        <ImageField
          value={f.imagePath}
          color={cats.find((c) => String(c.id) === String(f.categoryId))?.color}
          onChange={(imagePath) => setF((x: any) => ({ ...x, imagePath }))}
        />
      </div>
      <div className="mt-3"><ErrorBox>{err}</ErrorBox></div>
    </Modal>
  );
}

function AdjustModal({ product, onClose, onSaved }: { product: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [dir, setDir] = useState<'in' | 'out'>('out');
  const sizes: number[] = [...new Set<number>([...(product.packages ?? []).map((k: any) => k.pieces), ...(product.warehouse ?? []).map((w: any) => w.packSize)])].sort((a, b) => a - b);
  const [loc, setLoc] = useState<'SHOP' | 'WAREHOUSE'>('SHOP');
  const [size, setSize] = useState<number>(sizes[0] ?? 0);
  const [q, setQ] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      await post(`/products/${product.id}/adjust`, { quantity: dir === 'in' ? Number(q) : -Number(q), reason, location: loc, packSize: loc === 'WAREHOUSE' ? size : undefined });
      toast.ok('تم تسجيل التسوية');
      onSaved();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Modal open onClose={onClose} title={`تسوية مخزون: ${product.name}`} size="sm" footer={<Button onClick={save} disabled={!(Number(q) > 0) || reason.trim().length < 3}>تسجيل</Button>}>
      <div className="space-y-3">
        <div className="text-sm text-gray-600">
          المحل: <b>{qty(product.shopQty)}</b> قطعة{warehouseText(product) && <> · المخزن: <b>{warehouseText(product)}</b></>}
        </div>
        {sizes.length > 0 && (
          <Field label="المكان">
            <Select value={loc} onChange={(e) => setLoc(e.target.value as any)}>
              <option value="SHOP">المحل (بالقطعة)</option>
              <option value="WAREHOUSE">المخزن (بالكرتونة)</option>
            </Select>
          </Field>
        )}
        {loc === 'WAREHOUSE' && (
          <Field label="حجم الكرتونة">
            <Select value={size} onChange={(e) => setSize(Number(e.target.value))}>
              {sizes.map((z) => (
                <option key={z} value={z}>
                  {z} قطعة
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="نوع التسوية">
          <Select value={dir} onChange={(e) => setDir(e.target.value as any)}>
            <option value="out">نقص (تالف / فاقد / استهلاك)</option>
            <option value="in">زيادة (وُجدت بضاعة إضافية)</option>
          </Select>
        </Field>
        <Field label={loc === 'WAREHOUSE' ? 'عدد الكراتين' : 'الكمية'}><Input type="number" min="0" step={loc === 'WAREHOUSE' ? '1' : 'any'} value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        <Field label="السبب" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {Number(q) > 0 && loc === 'SHOP' && <div className="text-sm">المحل بعد التسوية: <b>{qty(product.shopQty + (dir === 'in' ? 1 : -1) * Number(q))}</b></div>}
        <ErrorBox>{err}</ErrorBox>
      </div>
    </Modal>
  );
}

function MovementsModal({ product, onClose }: { product: any; onClose: () => void }) {
  const { can } = useAuth();
  const { data, loading } = useFetch<any[]>(`/products/${product.id}/movements`);
  return (
    <Modal open onClose={onClose} title={`حركة الصنف: ${product.name}`} size="xl">
      {loading ? <Spinner /> : !data?.length ? <Empty>لا توجد حركات</Empty> : (
        <div className="max-h-[65vh] overflow-y-auto">
          <table className="tbl">
            <thead><tr><th>التاريخ</th><th>النوع</th><th>المكان</th><th>الكمية</th><th>الإجمالي بعدها</th>{can('products.view_cost') && <><th>تكلفة الوحدة</th><th>متوسط التكلفة</th></>}<th>المرجع</th><th>المستخدم</th></tr></thead>
            <tbody>
              {data.map((m) => (
                <tr key={m.id}>
                  <td className="text-gray-500">{fdt(m.createdAt)}</td>
                  <td>{MOVE_AR[m.type] ?? m.type}</td>
                  <td className="text-xs">{LOC_AR[m.location] ?? 'المحل'}</td>
                  <td>
                    <span className={`num font-bold ${m.quantity > 0 ? 'text-brand-700' : 'text-red-600'}`}>{m.quantity > 0 ? '+' : ''}{qty(m.quantity)}</span>
                    {m.packs ? <span className="text-xs text-gray-500 num"> ({m.packs > 0 ? '+' : ''}{qty(m.packs)} كرتونة ({qty(m.packSize)}))</span> : null}
                  </td>
                  <td className="num">{qty(m.balanceAfter)}</td>
                  {can('products.view_cost') && <><td className="num">{money(m.unitCost)}</td><td className="num">{money(m.avgCostAfter)}</td></>}
                  <td className="text-xs">{m.note}</td>
                  <td>{m.userName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

// ═════════ عبوات المنتج (كرتونة / بلاتة / شوال) ═════════
function PackagesEditor({ value, onChange, piecePrice }: { value: any[]; onChange: (v: any[]) => void; piecePrice: number }) {
  const { can } = useAuth();
  const { data: suppliers } = useFetch<any[]>(can('purchases.manage') ? '/suppliers' : null);
  const upd = (i: number, k: string, v: any) => onChange(value.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <div className="md:col-span-3 rounded-xl border border-gray-200 p-3">
      <div className="flex items-center justify-between mb-2">
        <div>
          <div className="text-sm font-bold text-gray-800">العبوات (كرتونة / بلاتة / شوال) <Help>العبوة = كام قطعة جوا الكرتونة. المخزن بيشيل كراتين مقفولة، والكاشير يقدر يبيع الكرتونة كاملة. لو حجم الكرتونة بيختلف من مورد لمورد، أضف عبوة لكل مورد.</Help></div>
          <div className="text-xs text-gray-500">المحل بيبيع بالقطعة، والمخزن بيشيل كراتين مقفولة. لو حجم الكرتونة بيختلف حسب المورد، أضف عبوة لكل مورد.</div>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([...value, { name: 'كرتونة', pieces: '', supplierId: '', barcode: '', sellPrice: '' }])}>
          + عبوة
        </Button>
      </div>
      {value.length === 0 ? (
        <div className="text-xs text-gray-400 py-2">لا توجد عبوات — المنتج يتباع ويتخزن بالقطعة فقط.</div>
      ) : (
        <div className="space-y-2">
          {value.map((k, i) => (
            <div key={i} className="grid grid-cols-2 sm:grid-cols-[1fr_5rem_1fr_1fr_1fr_auto] gap-2 items-end rounded-lg bg-gray-50 p-2" data-pack-row>
              <label className="min-w-0"><span className="block text-[11px] font-bold text-gray-500 mb-0.5">الاسم</span><Input value={k.name} onChange={(e) => upd(i, 'name', e.target.value)} /></label>
              <label className="min-w-0"><span className="block text-[11px] font-bold text-gray-500 mb-0.5">عدد القطع</span><Input type="number" min="2" step="1" value={k.pieces} onChange={(e) => upd(i, 'pieces', e.target.value)} /></label>
              <label className="min-w-0"><span className="block text-[11px] font-bold text-gray-500 mb-0.5">المورد</span>
                <Select value={k.supplierId} onChange={(e) => upd(i, 'supplierId', e.target.value)}>
                  <option value="">أي مورد</option>
                  {suppliers?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </label>
              <label className="min-w-0"><span className="block text-[11px] font-bold text-gray-500 mb-0.5">سعر بيع العبوة</span>
                <Input type="number" min="0" step="0.01" value={k.sellPrice} placeholder={Number(k.pieces) > 0 ? `تلقائي ${money(Number(k.pieces) * piecePrice)}` : 'تلقائي'} onChange={(e) => upd(i, 'sellPrice', e.target.value)} />
              </label>
              <label className="min-w-0"><span className="block text-[11px] font-bold text-gray-500 mb-0.5">باركود العبوة</span><Input value={k.barcode} onChange={(e) => upd(i, 'barcode', e.target.value)} dir="ltr" /></label>
              <Button type="button" size="sm" variant="ghost" className="text-red-600 h-10" onClick={() => onChange(value.filter((_, j) => j !== i))} title="إزالة العبوة">
                ✕
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ═════════ النقل بين المخزن والمحل ═════════
export function TransferModal({ product, onClose, onSaved }: { product: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [to, setTo] = useState<'SHOP' | 'WAREHOUSE' | 'OPEN'>('SHOP');
  const allSizes: number[] = [...new Set<number>([...(product.warehouse ?? []).filter((w: any) => w.packs > 0).map((w: any) => w.packSize), ...(product.packages ?? []).map((k: any) => k.pieces)])].sort((a, b) => a - b);
  const sizes = to === 'OPEN' ? allSizes.filter((z) => z > 1) : to === 'WAREHOUSE' ? [...new Set([...allSizes, 1])].sort((a, b) => a - b) : allSizes;
  const sizeName = (z: number) => (z === 1 ? 'قطع فكة' : `${packName(product.packages, z)} ${z} قطعة`);
  const [size, setSize] = useState<number>((product.warehouse ?? []).find((w: any) => w.packs > 0)?.packSize ?? sizes[0] ?? 0);
  const [packs, setPacks] = useState('1');
  const [busy, setBusy] = useState(false);
  const [ref] = useState(() => `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const inWh = (product.warehouse ?? []).find((w: any) => w.packSize === size)?.packs ?? 0;
  const n = Number(packs);
  const max = to === 'WAREHOUSE' ? Math.floor((product.shopQty ?? 0) / (size || 1)) : inWh;
  const save = async () => {
    setBusy(true);
    try {
      if (to === 'OPEN') await post('/stock/open-pack', { productId: product.id, packSize: size, packs: n, clientRef: ref });
      else await post('/stock/transfer', { productId: product.id, packSize: size, packs: n, to, clientRef: ref });
      toast.ok(to === 'OPEN' ? `اتفتح ${n} ${packName(product.packages, size)} — بقوا ${qty(n * size)} قطعة فكة في المخزن` : to === 'SHOP' ? `تم نقل ${n} ${size === 1 ? 'قطعة' : packName(product.packages, size)} للمحل (${qty(n * size)} قطعة)` : `تم نقل ${n} ${size === 1 ? 'قطعة' : packName(product.packages, size)} للمخزن`);
      onSaved();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} size="sm" title={`نقل: ${product.name}`} footer={<Button onClick={save} loading={busy} disabled={!(n > 0) || n % 1 !== 0 || n > max || !size || !sizes.includes(size)}>{to === 'OPEN' ? 'افتح' : 'نقل'}</Button>}>
      <div className="space-y-3">
        <div className="text-sm text-gray-600">
          المحل: <b>{qty(product.shopQty)}</b> قطعة · المخزن: <b>{warehouseText(product) || 'فاضي'}</b>
        </div>
        <FirstTip id="transfer" tone="blue">من المخزن للمحل: الكرتونة بتتفتح وتدخل المحل قطع. و«فتح كرتونة جوه المخزن» = الكرتونة تتفتح وقطعها تفضل في المخزن فكة. التكلفة مش بتتغير.</FirstTip>
        <Field label="الاتجاه">
          <Select value={to} onChange={(e) => setTo(e.target.value as any)}>
            <option value="SHOP">من المخزن ← للمحل (فتح الكرتونة قطع)</option>
            <option value="WAREHOUSE">من المحل ← للمخزن</option>
            <option value="OPEN">📦 فتح كرتونة جوه المخزن (تفضل قطع فكة في المخزن)</option>
          </Select>
        </Field>
        <Field label="إيه اللي هيتنقل">
          <Select value={size} onChange={(e) => setSize(Number(e.target.value))}>
            {!sizes.includes(size) && <option value={size}>اختار…</option>}
            {sizes.map((z) => (
              <option key={z} value={z}>
                {sizeName(z)} {to !== 'WAREHOUSE' ? `— في المخزن ${qty((product.warehouse ?? []).find((w: any) => w.packSize === z)?.packs ?? 0)}` : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={size === 1 ? 'عدد القطع' : 'العدد'} hint={`المتاح ${qty(max)}`}>
          <Input type="number" min="1" step="1" value={packs} onChange={(e) => setPacks(e.target.value)} autoFocus />
        </Field>
        {n > 0 && size > 0 && <div className="text-sm rounded-lg bg-brand-50 p-2">= <b className="num">{qty(n * size)}</b> قطعة {to === 'SHOP' ? 'تدخل المحل' : to === 'OPEN' ? 'فكة في المخزن' : 'تخرج من المحل'}</div>}
      </div>
    </Modal>
  );
}

function Categories() {
  const toast = useToast();
  const prompt = usePrompt();
  const { data, reload } = useFetch<any[]>('/categories');
  const [name, setName] = useState('');
  const [parentId, setParent] = useState('');
  const add = async () => {
    try {
      await post('/categories', { name, parentId: parentId || null });
      setName('');
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  const rename = async (c: any) => {
    const n = await prompt({ title: `تعديل اسم «${c.name}»`, input: 'الاسم الجديد' });
    if (!n) return;
    try {
      await put(`/categories/${c.id}`, { name: n, parentId: c.parentId });
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  const remove = async (c: any) => {
    try {
      await del(`/categories/${c.id}`);
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  const names = new Map((data ?? []).map((c) => [c.id, c.name]));
  const setColor = async (c: any, color: string | null) => {
    try {
      await put(`/categories/${c.id}`, { name: c.name, parentId: c.parentId, color });
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <Card>
      <div className="flex gap-2 p-3 border-b border-gray-100">
        <Input placeholder="اسم التصنيف" value={name} onChange={(e) => setName(e.target.value)} className="!w-64" />
        <Select value={parentId} onChange={(e) => setParent(e.target.value)} className="!w-48">
          <option value="">تصنيف رئيسي</option>
          {data?.map((c) => <option key={c.id} value={c.id}>تحت: {c.name}</option>)}
        </Select>
        <Button onClick={add} disabled={!name.trim()}>إضافة</Button>
      </div>
      <table className="tbl">
        <thead><tr><th>التصنيف</th><th>اللون في الكاشير</th><th>التصنيف الأب</th><th>عدد المنتجات</th><th /></tr></thead>
        <tbody>
          {data?.map((c) => (
            <tr key={c.id}>
              <td><CategoryBadge name={c.name} color={c.color} /></td>
              <td>
                <div className="flex items-center gap-1 flex-wrap">
                  {CATEGORY_PALETTE.map((p) => (
                    <button key={p.color} title={p.name} onClick={() => setColor(c, p.color)} className={`w-6 h-6 rounded-full border-2 cursor-pointer ${c.color === p.color ? 'border-gray-800 scale-110' : 'border-white shadow'}`} style={{ background: p.color }} />
                  ))}
                  <input type="color" value={c.color} onChange={(e) => setColor(c, e.target.value)} title="لون مخصص" className="w-7 h-7 cursor-pointer rounded border-0 bg-transparent p-0" />
                  {c.color !== c.defaultColor && <button className="text-xs text-gray-500 hover:text-gray-800 cursor-pointer ms-1" onClick={() => setColor(c, null)}>افتراضي</button>}
                </div>
              </td>
              <td>{c.parentId ? names.get(c.parentId) : '—'}</td>
              <td className="num">{c.productsCount}</td>
              <td>
                <Button size="sm" variant="ghost" onClick={() => rename(c)}>تعديل</Button>
                {c.productsCount === 0 && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => remove(c)}>حذف</Button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

// ═════════ صورة المنتج (اختياري) ═════════
function ImageField({ value, color, onChange }: { value: string | null; color?: string; onChange: (v: string | null) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [lib, setLib] = useState(false);
  const pick = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await uploadProductImage(file);
      onChange(r.fileName);
      toast.ok('تم رفع الصورة — اضغط حفظ لتثبيتها على المنتج');
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="md:col-span-3 rounded-xl border border-dashed border-gray-300 p-3">
      <div className="text-sm font-medium text-gray-700 mb-2">صورة المنتج (اختياري)</div>
      <div className="flex flex-wrap items-center gap-4">
        <ProductImage path={value} color={color} className="w-28 h-28 rounded-xl border border-gray-200 bg-white" iconSize={56} />
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" loading={busy} onClick={() => input.current?.click()}>
              {value ? '🔄 تغيير الصورة' : '🖼 اختيار صورة من الكمبيوتر'}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setLib(true)}>📁 من مكتبة الصور</Button>
            {value && (
              <Button type="button" variant="ghost" size="sm" className="text-red-600" onClick={() => onChange(null)}>
                ✕ إزالة الصورة
              </Button>
            )}
          </div>
          <p className="text-xs text-gray-500">PNG أو JPG أو JPEG أو WEBP — حتى {MAX_IMAGE_MB} ميجابايت. يمكن حفظ المنتج بدون صورة. إزالة الصورة لا تحذف الملف.</p>
          {value && <p className="text-xs text-gray-400 num" dir="ltr">{value}</p>}
        </div>
      </div>
      <input ref={input} type="file" accept={['.png', '.jpg', '.jpeg', '.webp', ...IMAGE_TYPES].join(',')} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      {lib && <ImageLibrary onClose={() => setLib(false)} onSelect={(n) => (onChange(n), setLib(false))} selected={value} />}
    </div>
  );
}

/** مكتبة الصور: كل الصور في مجلد صور المنتجات، بما فيها الصور المضافة يدويًا للمجلد */
export function ImageLibrary({ onClose, onSelect, selected }: { onClose: () => void; onSelect?: (fileName: string) => void; selected?: string | null }) {
  const toast = useToast();
  const prompt = usePrompt();
  const { data, loading, reload } = useFetch<any>('/product-images');
  const [q, setQ] = useState('');
  const files = (data?.files ?? []).filter((f: any) => !q || f.fileName.toLowerCase().includes(q.toLowerCase()));
  const remove = async (f: any) => {
    if ((await prompt({ title: 'حذف ملف الصورة نهائيًا؟', message: f.fileName, danger: true, confirmText: 'حذف' })) === null) return;
    try {
      await del(`/product-images/${encodeURIComponent(f.fileName)}`);
      toast.ok('تم حذف الملف');
      reload();
    } catch (e) {
      toast.err(e);
    }
  };
  const openFolder = async () => {
    try {
      await post('/product-images/open-folder');
    } catch (e) {
      toast.err(e);
    }
  };
  const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
  return (
    <Modal open onClose={onClose} size="xl" title="مكتبة صور المنتجات">
      {loading && !data ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <Input placeholder="بحث باسم الملف" value={q} onChange={(e) => setQ(e.target.value)} className="!w-64" />
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={reload}>↻ تحديث</Button>
              {data?.canOpenFolder && (
                <Button variant="outline" size="sm" onClick={openFolder}>📂 فتح مجلد الصور</Button>
              )}
            </div>
          </div>
          <div className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600 leading-6">
            لإضافة صور نزّلتها بنفسك: انسخها إلى المجلد التالي ثم اضغط «تحديث» واخترها من هنا.
            <div className="num text-gray-800 select-all" dir="ltr">{data?.folder}</div>
          </div>
          {data?.missing?.length > 0 && (
            <ErrorBox>
              صور مفقودة من المجلد (تظهر بأيقونة بديلة): {data.missing.map((m: any) => `${m.fileName} ← ${m.products.map((p: any) => p.name).join('، ')}`).join(' | ')}
            </ErrorBox>
          )}
          {!files.length ? (
            <Empty>لا توجد صور في المجلد بعد</Empty>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 max-h-[60vh] overflow-y-auto p-1">
              {files.map((f: any) => (
                <div key={f.fileName} className={`rounded-xl border-2 bg-white overflow-hidden ${selected === f.fileName ? 'border-brand-600' : 'border-gray-200'}`}>
                  <button type="button" disabled={!onSelect} onClick={() => onSelect?.(f.fileName)} className="block w-full cursor-pointer disabled:cursor-default">
                    <ProductImage path={f.fileName} className="w-full h-28 bg-white p-1" />
                  </button>
                  <div className="p-2 text-xs space-y-1">
                    <div className="truncate num" dir="ltr" title={f.fileName}>{f.fileName}</div>
                    <div className="text-gray-500">
                      {kb(f.size)} · {f.products.length ? `مستخدمة في ${f.products.length}` : 'غير مستخدمة'}
                    </div>
                    <div className="flex gap-1">
                      {onSelect && (
                        <Button size="sm" className="flex-1" onClick={() => onSelect(f.fileName)}>اختيار</Button>
                      )}
                      {!f.products.length && (
                        <Button size="sm" variant="ghost" className="text-red-600" onClick={() => remove(f)} title="حذف الملف">🗑</Button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
