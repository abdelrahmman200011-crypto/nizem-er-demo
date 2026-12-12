// تطبيق الموبايل (PWA): متابعة المحل من أي مكان — نفس الخادم ونفس قاعدة البيانات ونفس الصلاحيات
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '../auth';
import { useLiveMode } from '../live';
import { cx } from '../ui';
import { OfflineBar } from './kit';
import { setPreferDesktop } from './detect';
import { useEffect } from 'react';
import Home from './Home';
import Reports from './Reports';
import Stock from './Stock';
import Activity from './Activity';
import More from './More';
import Scan from './Scan';
import Counts from './Counts';
import CountSession from './CountSession';
import Inventory from './Inventory';
import ProductPage from './ProductPage';
import ProductEdit from './ProductEdit';
import Invoices, { InvoiceDetail } from './Invoices';
import Purchases, { PurchaseDetail } from './Purchases';
import PurchaseNew from './PurchaseNew';
import Reorder from '../pages/Reorder';

export default function MobileApp() {
  const { user, settings, can } = useAuth();
  const live = useLiveMode();
  useEffect(() => setPreferDesktop(false), []); // فتح /m يعني أن المستخدم يريد واجهة الموبايل
  const full = can('reports.financial');
  const tabs = [
    { to: '/m', icon: '🏠', label: 'الرئيسية', end: true, show: true },
    { to: '/m/inventory', icon: '📦', label: 'المخزون', show: can('products.view', 'sales.create') },
    { to: '/m/scan', icon: '📷', label: 'مسح', show: can('products.view', 'sales.create', 'inventory.adjust'), scan: true },
    { to: '/m/invoices', icon: '🧾', label: 'الفواتير', show: can('sales.view') },
    { to: '/m/more', icon: '☰', label: 'المزيد', show: true },
  ].filter((t) => t.show);

  return (
    <div className="min-h-screen bg-[#F0FDF9] flex flex-col max-w-xl mx-auto">
      <header className="sticky top-0 z-30 bg-gradient-to-l from-brand-800 to-[#064E3B] text-white pt-safe shadow">
        <div className="flex items-center gap-3 px-4 h-14">
          <div className="w-9 h-9 rounded-xl bg-white flex items-center justify-center shrink-0">
            <img src="/logo.svg" alt="" className="w-8 h-8" draggable={false} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-extrabold truncate leading-5">{settings.shop_name || 'Nizem ER'}</div>
            <div className="text-[11px] text-white/70 truncate">
              {user!.name} · {live === 'live' ? <span className="text-emerald-300">● متصل لحظيًا</span> : live === 'polling' ? 'تحديث كل 30 ثانية' : 'Nizem ER'}
            </div>
          </div>
        </div>
        <OfflineBar />
      </header>

      <main className="flex-1 px-4 pt-4 pb-28">
        <Routes>
          <Route index element={<Home />} />
          {full && <Route path="reports" element={<Reports />} />}
          {can('purchases.manage') && <Route path="reorder" element={<Reorder mobile />} />}
          <Route path="stock" element={<Stock />} />
          {can('products.view', 'sales.create', 'inventory.adjust') && <Route path="scan" element={<Scan />} />}
          {can('audit.view') && <Route path="activity" element={<Activity />} />}
          {can('inventory.count', 'inventory.adjust') && <Route path="count" element={<Counts />} />}
          {can('inventory.count', 'inventory.adjust') && <Route path="count/:id" element={<CountSession />} />}
          {can('products.view', 'sales.create') && <Route path="inventory" element={<Inventory />} />}
          {can('products.manage') && <Route path="product/new" element={<ProductEdit />} />}
          {can('products.manage') && <Route path="product/:id/edit" element={<ProductEdit />} />}
          {can('products.view') && <Route path="product/:id" element={<ProductPage />} />}
          {can('sales.view') && <Route path="invoices" element={<Invoices />} />}
          {can('sales.view') && <Route path="invoice/:id" element={<InvoiceDetail />} />}
          {can('purchases.manage', 'purchases.receive') && <Route path="purchases" element={<Purchases />} />}
          {can('purchases.manage', 'purchases.receive') && <Route path="purchase/new" element={<PurchaseNew />} />}
          {can('purchases.manage') && <Route path="purchase/:id" element={<PurchaseDetail />} />}
          <Route path="more" element={<More />} />
          <Route path="*" element={<Navigate to="/m" replace />} />
        </Routes>
      </main>

      <nav className="fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-gray-200 pb-safe">
        <div className="max-w-xl mx-auto flex">
          {tabs.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              className={({ isActive }) => cx('flex-1 flex flex-col items-center justify-center h-16 text-[11px] font-bold transition', isActive ? 'text-brand-700' : 'text-gray-500')}
            >
              {({ isActive }) => (
                <>
                  <span className={cx('text-xl leading-none rounded-full transition', (t as any).scan ? cx('w-12 h-12 -mt-5 flex items-center justify-center text-2xl shadow-lg border-4 border-white', isActive ? 'bg-brand-700' : 'bg-brand-600') : cx('px-3 py-1', isActive && 'bg-brand-100'))}>{t.icon}</span>
                  <span className="mt-0.5">{t.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
