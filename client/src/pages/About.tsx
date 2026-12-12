import { useFetch } from '../ui';
import { BRAND, COPYRIGHT, LINKS } from '../brand';

function ContactButton({ href, icon, label, value, color }: { href: string; icon: React.ReactNode; label: string; value: string; color: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 hover:border-brand-600 hover:shadow transition">
      <span className="w-10 h-10 rounded-full flex items-center justify-center text-white shrink-0" style={{ background: color }}>
        {icon}
      </span>
      <span className="leading-tight">
        <span className="block text-xs text-gray-500">{label}</span>
        <span className="block font-bold num" dir="ltr">{value}</span>
      </span>
    </a>
  );
}

const IgIcon = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="5" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
  </svg>
);

export default function About() {
  const { data } = useFetch<any>('/health');
  const d = BRAND.developer;
  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-8 text-center">
        <img src="/logo.svg" alt="Nizem ER" className="w-32 h-32 mx-auto" draggable={false} />
        <h1 className="text-3xl font-extrabold mt-2">{BRAND.product}</h1>
        <p className="text-gray-500">{BRAND.tagline}</p>
        <p className="text-sm text-gray-400 mt-1">
          الإصدار <span className="num">{data?.version && data.version !== 'web' ? data.version : '—'}</span>
        </p>
        <p className="mt-4 font-semibold text-brand-800">{COPYRIGHT}</p>
        <p className="text-xs text-gray-500 mt-1 leading-6">
          هذا البرنامج ملك لشركة {BRAND.company}. لا يجوز نسخه أو بيعه أو توزيعه أو تعديله دون إذن كتابي من الشركة.
        </p>
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6">
        <div className="text-sm text-gray-500 mb-1">تصميم وتطوير</div>
        <div className="text-2xl font-extrabold text-gray-900">{d.displayName}</div>
        <div className="text-brand-700 font-semibold" dir="ltr" style={{ textAlign: 'right' }}>
          {d.title}
        </div>
        <div className="text-sm text-gray-600 mt-1">{d.fullName}</div>
        <div className="grid sm:grid-cols-3 gap-3 mt-5">
          <ContactButton href={LINKS.instagram} icon={IgIcon} label="إنستجرام" value={`@${d.instagram}`} color="#d6249f" />
        </div>
      </div>
    </div>
  );
}
