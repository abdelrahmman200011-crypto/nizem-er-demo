// التحديث الحي: قناة واحدة مشتركة (Server-Sent Events) لكل التبويب.
// لو القناة لم تعمل (بروكسي يمنعها أو انقطاع) نرجع تلقائيًا للتحديث كل 30 ثانية.
import { useEffect, useRef, useState } from 'react';

export type LiveTopic = 'sales' | 'stock' | 'purchases' | 'cash' | 'customers' | 'notifications' | 'system';
type Listener = (topics: LiveTopic[]) => void;

const listeners = new Set<Listener>();
let es: EventSource | null = null;
let mode: 'live' | 'polling' | 'off' = 'off';
let pollTimer: number | undefined;
let retryTimer: number | undefined;
const modeListeners = new Set<(m: typeof mode) => void>();
const POLL_MS = 30000;

const ALL: LiveTopic[] = ['sales', 'stock', 'purchases', 'cash', 'customers', 'notifications', 'system'];

function setMode(m: typeof mode) {
  mode = m;
  modeListeners.forEach((f) => f(m));
}
const emit = (topics: LiveTopic[]) => listeners.forEach((l) => l(topics));

function startPolling() {
  if (pollTimer) return;
  setMode('polling');
  pollTimer = window.setInterval(() => document.visibilityState === 'visible' && emit(ALL), POLL_MS);
  // نحاول القناة الحية مرة أخرى كل دقيقة
  retryTimer = window.setTimeout(() => {
    stopPolling();
    connect();
  }, 60000);
}
function stopPolling() {
  window.clearInterval(pollTimer);
  window.clearTimeout(retryTimer);
  pollTimer = retryTimer = undefined;
}

function connect() {
  if (es || !listeners.size || typeof EventSource === 'undefined') {
    if (typeof EventSource === 'undefined') startPolling();
    return;
  }
  es = new EventSource('/api/events');
  es.addEventListener('hello', () => {
    stopPolling();
    setMode('live');
  });
  es.addEventListener('change', (e) => {
    try {
      emit(JSON.parse((e as MessageEvent).data).topics);
    } catch {
      /* رسالة غير مفهومة */
    }
  });
  es.addEventListener('revoked', () => {
    disconnect();
    window.dispatchEvent(new Event('auth:expired'));
  });
  es.onerror = () => {
    // المتصفح يعيد المحاولة بنفسه؛ لو أُغلقت نهائيًا (مثلًا 401) نتحول للتحديث الدوري
    if (es && es.readyState === EventSource.CLOSED) {
      es = null;
      startPolling();
    } else setMode('polling');
  };
}

function disconnect() {
  es?.close();
  es = null;
  stopPolling();
  setMode('off');
}

// عند الرجوع للتبويب أو عودة الإنترنت نحدّث فورًا
if (typeof window !== 'undefined') {
  const refreshNow = () => listeners.size && emit(ALL);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refreshNow());
  window.addEventListener('online', refreshNow);
}

/**
 * يستدعي onChange (مع تجميع 400ms) كلما تغيّرت بيانات أحد المواضيع المطلوبة.
 * مثال: useLive(['sales', 'cash'], reload)
 */
export function useLive(topics: LiveTopic[] | '*', onChange: () => void) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const key = topics === '*' ? '*' : topics.join(',');
  useEffect(() => {
    let t: number | undefined;
    const l: Listener = (changed) => {
      if (key !== '*' && !changed.some((c) => key.split(',').includes(c))) return;
      window.clearTimeout(t);
      t = window.setTimeout(() => cb.current(), 400);
    };
    listeners.add(l);
    connect();
    return () => {
      window.clearTimeout(t);
      listeners.delete(l);
      if (!listeners.size) disconnect();
    };
  }, [key]);
}

/** حالة الاتصال الحي لعرض مؤشر صغير: live = لحظي، polling = كل 30 ثانية */
export function useLiveMode() {
  const [m, setM] = useState(mode);
  useEffect(() => {
    modeListeners.add(setM);
    return () => void modeListeners.delete(setM);
  }, []);
  return m;
}
