// الجرد من الموبايل: قائمة الجرود وبدء جرد جديد
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { post } from '../api';
import { useLive } from '../live';
import { FirstTip } from '../loc';
import { cx, fdt, useFetch, useToast } from '../ui';
import { MCard, MError, Skeleton } from './kit';

export const COUNT_TONE: Record<string, string> = {
  DRAFT: 'bg-amber-100 text-amber-800',
  SUBMITTED: 'bg-sky-100 text-sky-800',
  APPROVED: 'bg-emerald-100 text-emerald-800',
  CANCELLED: 'bg-gray-100 text-gray-500',
};

export default function Counts() {
  const toast = useToast();
  const nav = useNavigate();
  const { data, error, reload } = useFetch<any[]>('/stock-counts');
  const { data: cats } = useFetch<any[]>('/categories');
  useLive(['stock'], reload);
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<'scan' | 'all'>('scan');
  const [cat, setCat] = useState('');
  const [loc, setLoc] = useState<'SHOP' | 'WAREHOUSE'>('SHOP');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      const r = await post<{ id: number }>('/stock-counts', { mode, location: loc, categoryId: mode === 'all' && cat ? Number(cat) : null });
      nav(`/m/count/${r.id}`);
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  };

  if (!data && error) return <MError msg={error} onRetry={reload} />;
  const open = (data ?? []).filter((c) => c.status === 'DRAFT' || c.status === 'SUBMITTED');
  const done = (data ?? []).filter((c) => c.status !== 'DRAFT' && c.status !== 'SUBMITTED').slice(0, 15);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-extrabold">📋 الجرد</h1>
        <button onClick={() => setCreating((v) => !v)} className="h-11 px-4 rounded-xl bg-brand-700 text-white font-extrabold active:scale-95">
          + جرد جديد
        </button>
      </div>

      <FirstTip id="counts">المحل بيتعد بالقطعة والمخزن بالكرتونة. امسح المنتج واكتب اللي على الرف — المخزون مش بيتغير غير بعد الاعتماد.</FirstTip>
      {creating && (
        <MCard title="بدء جرد جديد">
          <div className="px-4 pb-4 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <Choice on={loc === 'SHOP'} onClick={() => setLoc('SHOP')} title="🏪 المحل" sub="العدّ بالقطعة" />
              <Choice on={loc === 'WAREHOUSE'} onClick={() => setLoc('WAREHOUSE')} title="🏬 المخزن" sub="العدّ بالكرتونة" />
            </div>
            <Choice on={mode === 'scan'} onClick={() => setMode('scan')} title="📷 جرد بالمسح" sub="ابدأ فارغًا، وكل منتج تمسحه يُضاف للجرد — مناسب لجرد رف أو قسم" />
            <Choice on={mode === 'all'} onClick={() => setMode('all')} title="📦 جرد كل المنتجات" sub="قائمة بكل المنتجات النشطة (أو تصنيف واحد) لعدّها كلها" />
            {mode === 'all' && (
              <select value={cat} onChange={(e) => setCat(e.target.value)} className="w-full h-12 rounded-xl border border-gray-200 bg-white px-3">
                <option value="">كل المنتجات النشطة</option>
                {cats?.map((c) => (
                  <option key={c.id} value={c.id}>
                    تصنيف: {c.name}
                  </option>
                ))}
              </select>
            )}
            <p className="text-[11px] text-gray-500">المخزون لا يتغير أثناء العدّ — فقط بعد اعتماد صاحب الصلاحية. البيع يستمر عادي أثناء الجرد.</p>
            <button onClick={create} disabled={busy} className="w-full h-13 py-3 rounded-2xl bg-brand-700 text-white text-lg font-extrabold disabled:opacity-50 active:scale-[0.98]">
              بدء الجرد
            </button>
          </div>
        </MCard>
      )}

      {!data ? (
        <Skeleton rows={3} />
      ) : (
        <>
          <MCard title={`جرود مفتوحة (${open.length})`}>
            {open.length === 0 ? <div className="px-4 pb-4 text-sm text-gray-500">لا يوجد جرد مفتوح</div> : <List rows={open} />}
          </MCard>
          {done.length > 0 && (
            <MCard title="جرود سابقة">
              <List rows={done} />
            </MCard>
          )}
        </>
      )}
    </div>
  );
}

function Choice({ on, onClick, title, sub }: { on: boolean; onClick: () => void; title: string; sub: string }) {
  return (
    <button onClick={onClick} className={cx('w-full text-start rounded-2xl border-2 p-3 transition', on ? 'border-brand-600 bg-brand-50' : 'border-gray-200 bg-white')}>
      <div className="font-extrabold">{title}</div>
      <div className="text-xs text-gray-500 mt-0.5">{sub}</div>
    </button>
  );
}

function List({ rows }: { rows: any[] }) {
  return (
    <div className="divide-y divide-gray-100">
      {rows.map((c) => (
        <Link key={c.id} to={`/m/count/${c.id}`} className="flex items-center justify-between px-4 py-3 active:bg-gray-50">
          <div className="min-w-0">
            <div className="font-bold">
              جرد #{c.id} <span className="text-[11px] text-gray-500">{c.location === 'WAREHOUSE' ? 'مخزن' : 'محل'}</span> <span className={cx('text-[11px] rounded-full px-2 py-0.5 ms-1', COUNT_TONE[c.status])}>{c.statusName}</span>
            </div>
            <div className="text-[11px] text-gray-500 truncate">
              {c.createdByName} · {fdt(c.countDate)}
              {c.notes ? ` · ${c.notes}` : ''}
            </div>
          </div>
          <div className="text-end shrink-0">
            <div className="font-extrabold num">
              {c.countedCount}/{c.itemsCount}
            </div>
            <div className="text-[11px] text-gray-500">تم العدّ</div>
          </div>
        </Link>
      ))}
    </div>
  );
}
