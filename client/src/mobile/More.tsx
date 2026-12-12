import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { post } from '../api';
import { useAuth } from '../auth';
import { BRAND, COPYRIGHT, LINKS } from '../brand';
import { ChangePassword } from '../pages/Login';
import { useFetch, useToast } from '../ui';
import { ago, MCard } from './kit';
import { setPreferDesktop } from './detect';

// حدث التثبيت على أندرويد (Chrome) يُحفظ عند وصوله
let installEvent: any = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e;
  });
}

export default function More() {
  const { user, logout, can, setUser } = useAuth();
  const nav = useNavigate();
  const [pw, setPw] = useState(false);
  return (
    <div className="space-y-3">
      <MCard>
        <div className="p-4 flex items-center gap-3">
          <div className="w-12 h-12 rounded-full bg-brand-100 text-brand-800 flex items-center justify-center text-xl font-extrabold">{user!.name.slice(0, 1)}</div>
          <div>
            <div className="font-extrabold">{user!.name}</div>
            <div className="text-xs text-gray-500">
              {user!.roleName} · <span dir="ltr">{user!.username}</span>
            </div>
          </div>
        </div>
      </MCard>

      <InstallCard />
      <MyDevices />

      <MCard>
        <div className="divide-y divide-gray-100">
          {can('purchases.manage') && <Row icon="🚚" label="فواتير الشراء (المندوب)" onClick={() => nav('/m/purchases')} />}
          {!can('purchases.manage') && can('purchases.receive') && <Row icon="📥" label="البضاعة اللي استلمتها" onClick={() => nav('/m/purchases')} />}
          {can('purchases.manage') && <Row icon="📝" label="الطلبية (اطلب من المندوب)" onClick={() => nav('/m/reorder')} />}
          {can('reports.financial') && <Row icon="📊" label="التقارير" onClick={() => nav('/m/reports')} />}
          <Row icon="📉" label="النواقص" onClick={() => nav('/m/stock')} />
          {can('inventory.count', 'inventory.adjust') && <Row icon="📋" label="الجرد" onClick={() => nav('/m/count')} />}
          {can('audit.view') && <Row icon="🕒" label="سجل النشاط" onClick={() => nav('/m/activity')} />}
          <Row
            icon="💡"
            label="إعادة عرض الشروحات"
            onClick={async () => {
              await post('/auth/tips/reset').catch(() => undefined);
              if (user) setUser({ ...user, seenTips: [] });
            }}
          />
          <Row icon="🔑" label="تغيير كلمة المرور" onClick={() => setPw((v) => !v)} />
          {pw && (
            <div className="p-3">
              <ChangePassword />
            </div>
          )}
          <Row
            icon="🖥"
            label="فتح النسخة الكاملة (شاشة الكمبيوتر)"
            onClick={() => {
              setPreferDesktop(true);
              nav('/');
            }}
          />
          <Row icon="🚪" label="تسجيل الخروج من هذا الموبايل" danger onClick={logout} />
        </div>
      </MCard>

      <div className="text-center text-[11px] text-gray-500 leading-6 pt-2">
        <div>{COPYRIGHT}</div>
        <div>
          تطوير <b>{BRAND.developer.displayName}</b> · <span dir="ltr">{BRAND.developer.title}</span>
        </div>
        <div className="flex justify-center gap-3">
          <a href={LINKS.instagram} target="_blank" rel="noreferrer" dir="ltr">@{BRAND.developer.instagram}</a>
        </div>
      </div>
    </div>
  );
}

function Row({ icon, label, onClick, danger }: { icon: string; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={`w-full flex items-center gap-3 px-4 h-14 text-start font-bold active:bg-gray-50 ${danger ? 'text-red-600' : 'text-gray-800'}`}>
      <span className="text-xl">{icon}</span>
      <span className="flex-1">{label}</span>
      <span className="text-gray-300">‹</span>
    </button>
  );
}

function InstallCard() {
  const [standalone] = useState(() => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true);
  const [canPrompt, setCanPrompt] = useState(!!installEvent);
  useEffect(() => {
    const h = () => setCanPrompt(true);
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);
  if (standalone) return null;
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  return (
    <MCard title="📲 ثبّت التطبيق على الشاشة الرئيسية">
      <div className="px-4 pb-4 text-sm text-gray-600 space-y-2">
        <p>يفتح بضغطة واحدة مثل أي تطبيق، بملء الشاشة وبدون شريط المتصفح.</p>
        {canPrompt ? (
          <button
            onClick={async () => {
              installEvent?.prompt();
              await installEvent?.userChoice;
              installEvent = null;
              setCanPrompt(false);
            }}
            className="w-full h-12 rounded-xl bg-brand-700 text-white font-extrabold active:scale-95"
          >
            تثبيت Nizem ER
          </button>
        ) : ios ? (
          <p className="bg-gray-50 rounded-xl p-3">في Safari: اضغط زر المشاركة ⬆ ثم «إضافة إلى الشاشة الرئيسية».</p>
        ) : (
          <p className="bg-gray-50 rounded-xl p-3">في Chrome: اضغط ⋮ أعلى الشاشة ثم «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».</p>
        )}
        {!window.isSecureContext && <p className="text-amber-700 text-xs">التثبيت والكاميرا يحتاجان رابطًا آمنًا (https) — سيتم تجهيزه في مرحلة الوصول من الخارج.</p>}
      </div>
    </MCard>
  );
}

function MyDevices() {
  const toast = useToast();
  const { can } = useAuth();
  const { data, reload } = useFetch<any[]>('/auth/sessions');
  const revoke = async (s: any) => {
    if (!confirm(s.current ? 'تسجيل الخروج من هذا الموبايل؟' : `إنهاء جلسة «${s.deviceName}»${s.userName ? ` (${s.userName})` : ''}؟`)) return;
    try {
      await post(`/auth/sessions/${encodeURIComponent(s.id)}/revoke`);
      toast.ok('تم إنهاء الجلسة');
      if (s.current) window.dispatchEvent(new Event('auth:expired'));
      else reload();
    } catch (e) {
      toast.err(e);
    }
  };
  if (!data) return null;
  return (
    <MCard title={can('users.manage') ? '📱 الأجهزة المسجّل دخولها' : '📱 أجهزتي'}>
      <div className="divide-y divide-gray-100">
        {data.map((s) => (
          <div key={s.id} className="px-4 py-3 flex items-center gap-3">
            <div className="flex-1 min-w-0 text-sm">
              <div className="font-bold truncate">
                {s.deviceName} {s.current && <span className="text-[11px] bg-sky-100 text-sky-800 rounded-full px-2 py-0.5 ms-1">هذا الجهاز</span>}
              </div>
              <div className="text-[11px] text-gray-500">
                {s.userName} · آخر نشاط {ago(s.lastSeenAt)}
              </div>
            </div>
            <button onClick={() => revoke(s)} className="h-10 px-3 rounded-xl border border-red-200 text-red-600 text-sm font-bold active:scale-95">
              {s.current ? 'خروج' : 'إنهاء'}
            </button>
          </div>
        ))}
      </div>
    </MCard>
  );
}
