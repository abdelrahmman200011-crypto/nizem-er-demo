// سياق الطلب الحالي (الجهاز والعنوان) — يُضاف تلقائيًا لكل سطر في سجل العمليات
import { AsyncLocalStorage } from 'node:async_hooks';

export interface ReqContext {
  sessionId?: string;
  device?: string;
  ip?: string;
}

export const reqContext = new AsyncLocalStorage<ReqContext>();
export const currentContext = () => reqContext.getStore();

/** اسم مفهوم للجهاز من User-Agent (بدون أي بيانات شخصية) */
export function deviceFromUA(ua = ''): string {
  if (/Electron\//.test(ua)) return 'برنامج سطح المكتب';
  let os = 'جهاز غير معروف';
  if (/Android/i.test(ua)) {
    const m = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/);
    os = m && m[1] && m[1] !== 'K' ? `Android (${m[1].trim()})` : 'Android';
  } else if (/iPhone/.test(ua)) os = 'iPhone';
  else if (/iPad/.test(ua)) os = 'iPad';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/Mac OS X/.test(ua)) os = 'Mac';
  else if (/Linux/.test(ua)) os = 'Linux';
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser ? `${os} — ${browser}` : os;
}
