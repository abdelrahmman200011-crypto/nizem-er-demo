import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ReactNode, useEffect, useState } from 'react';
import { get } from './api';
import Setup from './pages/Setup';
import { useAuth } from './auth';
import { Spinner } from './ui';
import Layout from './Layout';
import Login, { ChangePassword } from './pages/Login';
import Dashboard from './pages/Dashboard';
import POS from './pages/POS';
import Sales from './pages/Sales';
import Products from './pages/Products';
import StockCounts from './pages/StockCounts';
import Purchases, { PurchaseForm } from './pages/Purchases';
import Suppliers from './pages/Suppliers';
import Customers from './pages/Customers';
import Cash from './pages/Cash';
import Expenses from './pages/Expenses';
import Reports from './pages/Reports';
import Users from './pages/Users';
import SettingsPage from './pages/Settings';
import Audit from './pages/Audit';
import About from './pages/About';
import PriceCheck from './pages/PriceCheck';
import OpeningStock from './pages/OpeningStock';
import Reorder from './pages/Reorder';
import MobileApp from './mobile/MobileApp';
import { isPhone, preferDesktop } from './mobile/detect';
import ErrorBoundary from './ErrorBoundary';

function Guard({ perm, children }: { perm: string[]; children: ReactNode }) {
  const { can } = useAuth();
  const { pathname } = useLocation();
  if (!can(...perm))
    return (
      <div className="bg-white border border-red-200 rounded-xl p-10 text-center">
        <div className="text-5xl mb-3">🔒</div>
        <h2 className="text-xl font-bold text-red-700">غير مصرح لك بالدخول لهذه الشاشة</h2>
        <p className="text-gray-500 mt-2">اطلب من صاحب المحل منحك الصلاحية إن كنت تحتاجها.</p>
      </div>
    );
  return <ErrorBoundary key={pathname}>{children}</ErrorBoundary>;
}

export default function App() {
  const { user, loading } = useAuth();
  const loc = useLocation();
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  useEffect(() => {
    get('/setup/status')
      .then((r) => setNeedsSetup(r.needsSetup))
      .catch(() => setNeedsSetup(false));
  }, []);
  if (loading || needsSetup === null) return <Spinner className="h-screen items-center" />;
  if (needsSetup) return <Setup onDone={() => setNeedsSetup(false)} />;
  if (!user) return <Login />;
  if (user.mustChangePassword) return <ChangePassword forced />;

  // واجهة الموبايل: /m — والموبايل يُوجَّه لها تلقائيًا إلا إذا اختار المستخدم النسخة الكاملة
  if (loc.pathname === '/m' || loc.pathname.startsWith('/m/')) {
    return (
      <Routes>
        <Route path="/m/*" element={<MobileApp />} />
      </Routes>
    );
  }
  if (loc.pathname === '/' && isPhone() && !preferDesktop()) return <Navigate to="/m" replace />;

  const r = (path: string, perm: string[], el: ReactNode) => <Route path={path} element={<Guard perm={perm}>{el}</Guard>} />;
  return (
    <Layout>
      <Routes>
        {r('/', ['dashboard.view'], <Dashboard />)}
        {r('/pos', ['sales.create'], <POS />)}
        {r('/sales', ['sales.view'], <Sales />)}
        {r('/products', ['products.view'], <Products />)}
        {r('/price-check', ['products.view', 'sales.create'], <PriceCheck />)}
        {r('/opening-stock', ['inventory.adjust'], <OpeningStock />)}
        {r('/reorder', ['purchases.manage'], <Reorder />)}
        {r('/stock-counts', ['inventory.count', 'inventory.adjust'], <StockCounts />)}
        {r('/purchases', ['purchases.manage', 'purchases.receive'], <Purchases />)}
        {r('/purchases/new', ['purchases.manage', 'purchases.receive'], <PurchaseForm />)}
        {r('/purchases/:id/edit', ['purchases.manage'], <PurchaseForm />)}
        {r('/suppliers', ['suppliers.manage', 'purchases.manage'], <Suppliers />)}
        {r('/customers', ['customers.view'], <Customers />)}
        {r('/cash', ['cashbox.view', 'shifts.manage'], <Cash />)}
        {r('/expenses', ['expenses.view', 'expenses.create'], <Expenses />)}
        {r('/reports', ['reports.financial'], <Reports />)}
        {r('/users', ['users.manage'], <Users />)}
        {r('/settings', ['settings.manage'], <SettingsPage />)}
        {r('/audit', ['audit.view'], <Audit />)}
        <Route path="/account" element={<ChangePassword />} />
        <Route path="/about" element={<About />} />
        <Route path="*" element={<Navigate to={user.permissions.includes('dashboard.view') ? '/' : '/pos'} replace />} />
      </Routes>
    </Layout>
  );
}
