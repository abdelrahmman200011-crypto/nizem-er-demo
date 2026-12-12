import { ReactNode, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './auth';
import { get, post } from './api';
import { cx, fdt } from './ui';
import { BRAND } from './brand';
import { PRIORITY, useShortcuts } from './shortcuts';
import ShortcutsHelp from './ShortcutsHelp';

const NAV: { to: string; label: string; icon: string; perm: string[]; hideIf?: string }[] = [
  { to: '/', label: 'لوحة التحكم', icon: '📊', perm: ['dashboard.view'] },
  { to: '/pos', label: 'الكاشير', icon: '🛒', perm: ['sales.create'] },
  { to: '/sales', label: 'الفواتير والمرتجعات', icon: '🧾', perm: ['sales.view'] },
  { to: '/price-check', label: 'اعرف السعر', icon: '🔎', perm: ['products.view', 'sales.create'] },
  { to: '/products', label: 'المنتجات والمخزون', icon: '📦', perm: ['products.view'] },
  { to: '/stock-counts', label: 'الجرد', icon: '📋', perm: ['inventory.count', 'inventory.adjust'] },
  { to: '/purchases', label: 'المشتريات', icon: '🚚', perm: ['purchases.manage'] },
  { to: '/reorder', label: 'الطلبية', icon: '📝', perm: ['purchases.manage'] },
  { to: '/purchases', label: 'استلام البضاعة', icon: '📥', perm: ['purchases.receive'], hideIf: 'purchases.manage' },
  { to: '/suppliers', label: 'الموردون', icon: '🏭', perm: ['suppliers.manage', 'purchases.manage'] },
  { to: '/customers', label: 'العملاء والديون', icon: '👥', perm: ['customers.view'] },
  { to: '/cash', label: 'الخزينة وإغلاق اليوم', icon: '💰', perm: ['cashbox.view', 'shifts.manage'] },
  { to: '/expenses', label: 'المصروفات', icon: '💸', perm: ['expenses.view', 'expenses.create'] },
  { to: '/reports', label: 'التقارير والأرباح', icon: '📈', perm: ['reports.financial'] },
  { to: '/users', label: 'المستخدمون والصلاحيات', icon: '🔐', perm: ['users.manage'] },
  { to: '/settings', label: 'الإعدادات والنسخ', icon: '⚙️', perm: ['settings.manage'] },
  { to: '/audit', label: 'سجل العمليات', icon: '🕓', perm: ['audit.view'] },
];

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    const net = (e: Event) => setOnline((e as CustomEvent).detail);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    window.addEventListener('net:status', net);
    const t = setInterval(() => get('/health').catch(() => undefined), 30000);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      window.removeEventListener('net:status', net);
      clearInterval(t);
    };
  }, []);
  return online;
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ rows: any[]; unread: number }>({ rows: [], unread: 0 });
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const load = () => get('/notifications').then(setData).catch(() => undefined);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => {
      clearInterval(t);
      document.removeEventListener('mousedown', h);
    };
  }, []);
  const go = async (n: any) => {
    await post(`/notifications/${n.id}/read`).catch(() => undefined);
    setOpen(false);
    load();
    if (n.type === 'APPROVAL') nav('/sales?tab=approvals');
    else if (n.type === 'LOW_STOCK' || n.type === 'EXPIRY') nav('/products?filter=low');
    else if (n.type === 'BACKUP') nav('/settings');
    else if (n.type === 'SECURITY') nav('/settings?tab=remote');
  };
  const icon: Record<string, string> = { LOW_STOCK: '📉', EXPIRY: '⏳', APPROVAL: '✋', BACKUP: '💾', SECURITY: '🛡' };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => (setOpen(!open), load())} className="relative p-2 rounded-lg hover:bg-gray-100 cursor-pointer" title="التنبيهات">
        <span className="text-xl">🔔</span>
        {data.unread > 0 && <span className="absolute -top-0.5 -start-0.5 bg-red-600 text-white text-[10px] font-bold rounded-full min-w-5 h-5 px-1 flex items-center justify-center">{data.unread}</span>}
      </button>
      {open && (
        <div className="absolute end-0 mt-2 w-96 max-h-[70vh] overflow-y-auto bg-white rounded-xl shadow-xl border border-gray-200 z-40">
          <div className="flex justify-between items-center px-4 py-2 border-b">
            <b>التنبيهات</b>
            <button className="text-xs text-brand-700 cursor-pointer" onClick={() => post('/notifications/read-all').then(load)}>
              تعليم الكل كمقروء
            </button>
          </div>
          {data.rows.length === 0 && <div className="p-6 text-center text-gray-400">لا توجد تنبيهات</div>}
          {data.rows.map((n) => (
            <button key={n.id} onClick={() => go(n)} className={cx('w-full text-start px-4 py-3 border-b border-gray-50 hover:bg-gray-50 flex gap-3 cursor-pointer', !n.isRead && 'bg-amber-50/60')}>
              <span className="text-xl">{icon[n.type] ?? 'ℹ️'}</span>
              <span className="flex-1">
                <span className="block font-semibold text-sm">{n.title}</span>
                <span className="block text-xs text-gray-600">{n.message}</span>
                <span className="block text-[11px] text-gray-400 mt-0.5">{fdt(n.createdAt)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { user, settings, can, logout } = useAuth();
  const online = useOnline();
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(loc.pathname === '/pos');
  const [help, setHelp] = useState(false);
  const navTo = useNavigate();
  // اختصارات عامة لكل الشاشات (شاشة الكاشير تستبدلها بوظائفها الخاصة)
  useShortcuts(
    {
      'ctrl+n': () => {
        if (can('sales.create')) navTo('/pos');
      },
      'ctrl+f': () => {
        const el = [...document.querySelectorAll<HTMLInputElement>('[data-search]')].find((x) => x.offsetParent !== null);
        if (!el) return false;
        el.focus();
        el.select();
      },
      'ctrl+p': () => {
        window.print();
      },
    },
    { priority: PRIORITY.global },
  );
  useEffect(() => {
    if (loc.pathname === '/pos') setCollapsed(true);
  }, [loc.pathname]);

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className={cx('no-print bg-brand-900 text-white flex flex-col shrink-0 transition-all', collapsed ? 'w-16' : 'w-60')}>
        <div className="flex items-center gap-2 px-3 h-16 border-b border-white/10">
          <div className="w-11 h-11 rounded-xl bg-white/95 shadow flex items-center justify-center shrink-0"><img src="/logo.svg" alt="Nizem ER" className="w-10 h-10" draggable={false} /></div>
          {!collapsed && (
            <div className="leading-tight">
              <div className="font-extrabold">Nizem ER</div>
              <div className="text-[11px] text-white/60">إدارة المحل من مكان واحد</div>
            </div>
          )}
        </div>
        <nav className="flex-1 overflow-y-auto py-2">
          {NAV.filter((n) => can(...n.perm) && !(n.hideIf && can(n.hideIf))).map((n) => (
            <NavLink key={n.label} to={n.to} end={n.to === '/'} title={n.label} className={({ isActive }) => cx('flex items-center gap-3 mx-2 my-0.5 px-3 py-2 rounded-lg text-sm font-semibold', isActive ? 'bg-white text-brand-800' : 'text-white/85 hover:bg-white/10')}>
              <span className="text-lg w-6 text-center">{n.icon}</span>
              {!collapsed && <span>{n.label}</span>}
            </NavLink>
          ))}
        </nav>
        <NavLink to="/about" title="عن البرنامج" className={({ isActive }) => cx('block border-t border-white/10 px-3 py-2 text-[11px] leading-5 hover:bg-white/10', isActive ? 'text-white' : 'text-white/60')}>
          {collapsed ? <span className="block text-center text-base">ⓘ</span> : <>© {BRAND.year} {BRAND.company}<br />تطوير {BRAND.developer.displayName}</>}
        </NavLink>
        <button onClick={() => setCollapsed(!collapsed)} className="py-2 text-white/60 hover:text-white text-sm border-t border-white/10 cursor-pointer">
          {collapsed ? '⟨⟨' : '⟩⟩ طي القائمة'}
        </button>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print h-16 bg-white border-b border-gray-200 flex items-center justify-between px-5 shrink-0">
          <div className="font-bold text-gray-700 truncate">{settings.shop_name}</div>
          <div className="flex items-center gap-3">
            <span className={cx('flex items-center gap-1.5 text-xs font-semibold rounded-full px-2.5 py-1', online ? 'bg-brand-50 text-brand-700' : 'bg-red-100 text-red-700 animate-pulse')}>
              <span className={cx('w-2 h-2 rounded-full', online ? 'bg-brand-500' : 'bg-red-600')} />
              {online ? 'متصل' : 'غير متصل — لن تُحفظ العمليات'}
            </span>
            <button onClick={() => setHelp(true)} className="h-9 px-2.5 rounded-lg hover:bg-gray-100 text-sm font-semibold text-gray-600 cursor-pointer" title="اختصارات لوحة المفاتيح">
              ⌨ <span className="hidden xl:inline">الاختصارات</span>
            </button>
            <Notifications />
            <NavLink to="/account" className="text-sm text-end leading-tight hover:bg-gray-50 rounded-lg px-2 py-1">
              <div className="font-bold">{user!.name}</div>
              <div className="text-xs text-gray-500">{user!.roleName}</div>
            </NavLink>
            <button onClick={logout} className="text-sm text-red-600 hover:bg-red-50 px-3 py-1.5 rounded-lg font-semibold cursor-pointer">
              خروج
            </button>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto p-5">{children}</main>
        <ShortcutsHelp open={help} onClose={() => setHelp(false)} />
      </div>
    </div>
  );
}
