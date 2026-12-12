import { useRef, useState } from 'react';
import { qs } from '../api';
import { useLive } from '../live';
import { ACT, ENT } from '../pages/Audit';
import { cx, useFetch } from '../ui';
import { MCard, MError, presetRange, Range, RangePicker, Skeleton } from './kit';

const TIME = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
const DAYF = new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' });

const ICON: Record<string, string> = { sale: '🧾', sales_return: '↩', expense: '💸', purchase: '🚚', product: '📦', cashbox: '💰', cash_session: '🔒', user: '👤', customer: '👥', customer_payment: '💵', stock_count: '📋', approval: '✋', system: '⚙' };

/** سجل نشاط المستخدمين: من فعل ماذا ومتى ومن أي جهاز */
export default function Activity() {
  const [range, setRange] = useState<Range>(presetRange('today'));
  const [userId, setUserId] = useState<number | ''>('');
  const { data, error, reload, loading } = useFetch<any[]>(`/mobile/activity${qs({ from: range.from, to: range.to, userId })}`);
  useLive('*', reload);
  // قائمة المستخدمين تتجمع من كل ما ظهر حتى لا تختفي عند اختيار مستخدم واحد
  const known = useRef(new Map<number, string>());
  for (const r of data ?? []) if (r.userId) known.current.set(r.userId, r.userName);
  const users = [...known.current.entries()];

  const groups: { day: string; rows: any[] }[] = [];
  for (const r of data ?? []) {
    const day = DAYF.format(new Date(r.createdAt));
    if (groups.at(-1)?.day !== day) groups.push({ day, rows: [] });
    groups.at(-1)!.rows.push(r);
  }

  return (
    <div className="space-y-3">
      <RangePicker value={range} onChange={setRange} />
      {(users.length > 1 || userId) && (
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
          <Chip on={userId === ''} onClick={() => setUserId('')}>الكل</Chip>
          {users.map(([id, name]) => (
            <Chip key={id} on={userId === id} onClick={() => setUserId(id)}>
              {name}
            </Chip>
          ))}
        </div>
      )}
      {!data && error ? (
        <MError msg={error} onRetry={reload} />
      ) : !data ? (
        <Skeleton rows={5} />
      ) : data.length === 0 ? (
        <MCard>
          <div className="p-6 text-center text-gray-500">لا توجد عمليات في هذه الفترة</div>
        </MCard>
      ) : (
        <div className={cx('space-y-3', loading && 'opacity-60')}>
          {groups.map((g) => (
            <MCard key={g.day} title={g.day}>
              <ol className="pb-2">
                {g.rows.map((r) => (
                  <li key={r.id} className={cx('flex gap-3 px-4 py-2.5', r.action === 'LOGIN_FAILED' && 'bg-red-50')}>
                    <div className="w-9 h-9 shrink-0 rounded-full bg-brand-50 flex items-center justify-center text-base">{ICON[r.entityType] ?? '•'}</div>
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="flex justify-between gap-2">
                        <b className="truncate">
                          {ACT[r.action] ?? r.action} {ENT[r.entityType] ?? ''}
                          {r.entityId ? <span className="text-gray-400 font-normal num"> #{r.entityId}</span> : null}
                        </b>
                        <span className="text-[11px] text-gray-400 num shrink-0">{TIME.format(new Date(r.createdAt))}</span>
                      </div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {r.userName}
                        {r.summary ? ` · ${r.summary}` : ''}
                        {r.device ? ` · 📱 ${r.device}` : ''}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </MCard>
          ))}
          {data.length >= 150 && <p className="text-center text-xs text-gray-500">يُعرض آخر 150 عملية — اختر فترة أقصر أو مستخدمًا لرؤية المزيد</p>}
        </div>
      )}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={cx('shrink-0 h-9 px-4 rounded-full text-sm font-bold border', on ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-200')}>
      {children}
    </button>
  );
}
