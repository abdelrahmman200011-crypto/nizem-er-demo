// تحديد هل نعرض واجهة الموبايل، وتسجيل عامل الخدمة (PWA)
const KEY = 'nizem.preferDesktop';

export const isElectron = () => /Electron\//.test(navigator.userAgent);

/** موبايل = شاشة ضيقة + لمس (ولا يشمل برنامج سطح المكتب أبدًا) */
export function isPhone() {
  if (isElectron()) return false;
  const narrow = window.matchMedia?.('(max-width: 767px)').matches;
  const touch = window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  return !!narrow && !!touch;
}

export function preferDesktop() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setPreferDesktop(v: boolean) {
  try {
    if (v) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* التخزين غير متاح — نكمل بدونه */
  }
}

/** يسجّل عامل الخدمة على الروابط الآمنة فقط (https أو localhost)، وليس داخل برنامج سطح المكتب */
export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || isElectron() || !window.isSecureContext || location.port === '5173') return; // ليس أثناء التطوير
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  });
}
