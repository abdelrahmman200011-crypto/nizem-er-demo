// نظام اختصارات لوحة المفاتيح — مصمم للابتوب Windows:
// • بدون مفاتيح F (تحتاج Fn في أغلب اللابتوبات)
// • يعتمد على مكان الزر الفعلي (e.code) فيعمل والكيبورد عربي أو إنجليزي (Ctrl+N بالعربي تُرسل «ى»)
// • بدون Ctrl+Shift أو Alt+Shift (يغيّران لغة الكيبورد في Windows)
// • الطبقات: النوافذ المنبثقة لها أولوية على الصفحة، والصفحة على الاختصارات العامة
import { useEffect, useRef } from 'react';

export type Combo = 'ctrl+n' | 'ctrl+f' | 'ctrl+enter' | 'ctrl+p' | 'escape' | 'f2' | 'f9' | '*';
type Handler = (e: KeyboardEvent) => boolean | void; // إرجاع false = لم يُعالَج، يمر للطبقة التالية
interface Layer {
  id: number;
  priority: number;
  exclusive: boolean;
  map: () => Partial<Record<Combo, Handler>>;
}

export const PRIORITY = { global: 0, page: 10, modal: 100, numpad: 200 };

const layers: Layer[] = [];
let seq = 0;
let installed = false;

/** يحوّل ضغطة المفتاح إلى اسم ثابت بغض النظر عن لغة الكيبورد */
export function comboOf(e: KeyboardEvent): string {
  const code = e.code || '';
  let key = '';
  if (code.startsWith('Key')) key = code.slice(3).toLowerCase();
  else if (code === 'Enter' || code === 'NumpadEnter') key = 'enter';
  else if (code === 'Escape' || e.key === 'Escape') key = 'escape';
  else if (/^F\d{1,2}$/.test(code)) key = code.toLowerCase();
  else key = (e.key || '').toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  return `${ctrl ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey && ctrl ? 'shift+' : ''}${key}`;
}

function onKeyDown(e: KeyboardEvent) {
  if (e.isComposing) return;
  // تجاهل التكرار عند الضغط المستمر على Ctrl+Enter وغيره حتى لا تُرسل الفاتورة مرتين
  if (e.repeat && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    return;
  }
  const c = comboOf(e);
  const sorted = [...layers].sort((a, b) => b.priority - a.priority || b.id - a.id);
  for (const layer of sorted) {
    const map = layer.map();
    const h = map[c as Combo] ?? map['*'];
    if (h) {
      const r = h(e);
      if (r !== false) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
    if (layer.exclusive) {
      // نافذة مفتوحة: نمنع اختصارات Ctrl من الوصول للصفحة خلفها (مثلًا Ctrl+Enter لا يتم البيع خلف رسالة تأكيد)
      if (e.ctrlKey || e.metaKey) e.preventDefault();
      return;
    }
  }
}

/** يسجّل اختصارات طبقة ما طوال فترة ظهورها */
export function useShortcuts(map: Partial<Record<Combo, Handler>>, opts: { priority?: number; exclusive?: boolean; enabled?: boolean } = {}) {
  const ref = useRef(map);
  ref.current = map;
  const { priority = PRIORITY.page, exclusive = false, enabled = true } = opts;
  useEffect(() => {
    if (!enabled) return;
    if (!installed) {
      window.addEventListener('keydown', onKeyDown, true);
      installed = true;
    }
    const layer: Layer = { id: ++seq, priority, exclusive, map: () => ref.current };
    layers.push(layer);
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [priority, exclusive, enabled]);
}

/** شارة مفتاح صغيرة تظهر على الأزرار */
export function Kbd({ children, light }: { children: React.ReactNode; light?: boolean }) {
  return (
    <kbd
      dir="ltr"
      className={`inline-block rounded-md border px-1.5 py-0.5 text-[11px] font-bold font-sans leading-none ${light ? 'border-white/40 bg-white/15 text-white' : 'border-gray-300 bg-gray-50 text-gray-600'}`}
    >
      {children}
    </kbd>
  );
}

export const SHORTCUTS_HELP: { keys: string; label: string; where: string }[] = [
  { keys: 'Ctrl + N', label: 'فاتورة جديدة (من أي شاشة يفتح الكاشير)', where: 'الكاشير' },
  { keys: 'Ctrl + F', label: 'الذهاب لخانة البحث / الباركود', where: 'كل الشاشات' },
  { keys: 'Ctrl + Enter', label: 'إتمام البيع', where: 'الكاشير' },
  { keys: 'Ctrl + P', label: 'طباعة آخر فاتورة (أو طباعة الصفحة الحالية)', where: 'كل الشاشات' },
  { keys: 'Esc', label: 'رجوع: إغلاق النافذة المفتوحة أو مسح خانة البحث', where: 'كل الشاشات' },
  { keys: 'Enter', label: 'إضافة المنتج بعد كتابة الكود أو مسح الباركود', where: 'خانة البحث' },
  { keys: '3*الكود', label: 'إضافة 3 قطع مرة واحدة', where: 'خانة البحث' },
  { keys: '0-9 ، ⌫ ، Enter', label: 'الكتابة في لوحة الأرقام ثم التأكيد', where: 'لوحة الأرقام' },
];
