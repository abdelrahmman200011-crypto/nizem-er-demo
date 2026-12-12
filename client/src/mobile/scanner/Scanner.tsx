// الكاميرا الخلفية + إطار التصويب + الفلاش. يقرأ تلقائيًا ويمنع القراءة المكررة:
// - يجب أن يقرأ نفس الكود مرتين متتاليتين قبل اعتماده (يمنع القراءة الخاطئة)
// - بعد اعتماد كود يتوقف حتى يضغط المستخدم «مسح التالي»، ونفس الكود يُتجاهل لثانيتين بعد الاستئناف
import { useCallback, useEffect, useRef, useState } from 'react';
import { acceptable, Detection, Engine, getEngine } from './engine';

export interface ScannerProps {
  paused: boolean;
  onDetected: (d: Detection) => void;
}

type CamState = 'starting' | 'running' | 'denied' | 'nocamera' | 'insecure' | 'error';

const CONFIRM_MS = 1500;
const SAME_CODE_COOLDOWN_MS = 2000;

export function beep() {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AC();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 1700;
    g.gain.value = 0.15;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.09);
    o.onended = () => ctx.close();
  } catch {
    /* بدون صوت */
  }
  navigator.vibrate?.(60);
}

export default function Scanner({ paused, onDetected }: ScannerProps) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [state, setState] = useState<CamState>('starting');
  const [engineName, setEngineName] = useState('');
  const [torch, setTorch] = useState<boolean | null>(null); // null = غير مدعوم
  const pausedRef = useRef(paused);
  const cb = useRef(onDetected);
  cb.current = onDetected;
  const last = useRef<{ code: string; at: number } | null>(null); // أول قراءة بانتظار التأكيد
  const lastReported = useRef<{ code: string; at: number } | null>(null);

  useEffect(() => {
    if (pausedRef.current && !paused && lastReported.current) lastReported.current.at = Date.now(); // تبدأ مهلة نفس الكود من لحظة الاستئناف
    pausedRef.current = paused;
    last.current = null;
  }, [paused]);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  const start = useCallback(async () => {
    if (!window.isSecureContext) return setState('insecure');
    if (!navigator.mediaDevices?.getUserMedia) return setState('nocamera');
    setState('starting');
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      stream.current = s;
      const v = video.current!;
      v.srcObject = s;
      await v.play().catch(() => undefined);
      const track = s.getVideoTracks()[0];
      const caps: any = track.getCapabilities?.() ?? {};
      setTorch(caps.torch ? false : null);
      // تركيز تلقائي مستمر إن كان مدعومًا
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => undefined);
      setState('running');
    } catch (e: any) {
      const n = e?.name;
      setState(n === 'NotAllowedError' || n === 'SecurityError' ? 'denied' : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'nocamera' : 'error');
    }
  }, []);

  // تشغيل الكاميرا، وإيقافها عند الخروج أو إخفاء التطبيق (توفير البطارية والخصوصية)
  useEffect(() => {
    start();
    const vis = () => (document.visibilityState === 'hidden' ? stop() : !stream.current && start());
    document.addEventListener('visibilitychange', vis);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      stop();
    };
  }, [start, stop]);

  // حلقة القراءة
  useEffect(() => {
    if (state !== 'running') return;
    let alive = true;
    let engine: Engine | null = null;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const tick = async () => {
      if (!alive) return;
      const v = video.current;
      if (!pausedRef.current && v && v.readyState >= 2 && v.videoWidth) {
        try {
          engine ??= await getEngine();
          setEngineName(engine.name); // React يتجاهل نفس القيمة
          // نقرأ الشريط الأوسط فقط (منطقة التصويب) — أسرع وأدق
          const vw = v.videoWidth;
          const vh = v.videoHeight;
          const sw = vw * 0.9;
          const sh = Math.min(vh * 0.5, sw * 0.6);
          const scale = Math.min(1, 960 / sw);
          canvas.width = Math.round(sw * scale);
          canvas.height = Math.round(sh * scale);
          ctx.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
          const d = await engine.detect(canvas);
          if (d && acceptable(d) && !pausedRef.current) {
            const now = Date.now();
            const rep = lastReported.current;
            if (rep && rep.code === d.code && now - rep.at < SAME_CODE_COOLDOWN_MS) {
              rep.at = now; // ما زال أمام الكاميرا: لا نكرره
            } else if (last.current && last.current.code === d.code && now - last.current.at < CONFIRM_MS) {
              last.current = null;
              lastReported.current = { code: d.code, at: now };
              beep();
              cb.current(d);
            } else {
              last.current = { code: d.code, at: now };
            }
          }
        } catch {
          /* إطار غير صالح — نكمل */
        }
      }
      if (alive) setTimeout(tick, engine?.name === 'native' ? 90 : 140);
    };
    tick();
    return () => {
      alive = false;
    };
  }, [state]);

  const toggleTorch = async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as any] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  };

  const msg: Record<Exclude<CamState, 'running' | 'starting'>, string> = {
    denied: 'الكاميرا غير مسموح بها. اسمح للتطبيق باستخدام الكاميرا من إعدادات المتصفح ثم أعد المحاولة — أو اكتب الباركود يدويًا بالأسفل.',
    nocamera: 'لا توجد كاميرا متاحة على هذا الجهاز — اكتب الباركود يدويًا بالأسفل.',
    insecure: 'الكاميرا تحتاج رابطًا آمنًا (https). افتح التطبيق من الرابط الآمن، أو اكتب الباركود يدويًا بالأسفل.',
    error: 'تعذّر تشغيل الكاميرا. أغلق أي تطبيق آخر يستخدمها ثم أعد المحاولة.',
  };

  return (
    <div className="relative w-full aspect-[4/3] bg-black rounded-2xl overflow-hidden select-none" data-scanner-state={state} data-engine={engineName}>
      <video ref={video} className="absolute inset-0 w-full h-full object-cover" playsInline muted autoPlay />
      {state === 'running' && (
        <>
          {/* إطار التصويب */}
          <div className="absolute inset-x-[5%] top-1/2 -translate-y-1/2 h-[42%] rounded-xl border-[3px] border-white/90 shadow-[0_0_0_2000px_rgba(0,0,0,0.35)]">
            {!paused && <div className="absolute inset-x-2 h-0.5 bg-emerald-400 shadow-[0_0_12px_#34d399] animate-[scanline_1.6s_ease-in-out_infinite]" />}
          </div>
          <div className="absolute bottom-2 inset-x-0 text-center text-white text-xs font-bold drop-shadow">
            {paused ? '⏸ متوقف' : 'وجّه الكاميرا للباركود داخل الإطار'}
          </div>
          {torch !== null && (
            <button onClick={toggleTorch} className="absolute top-2 left-2 w-12 h-12 rounded-full bg-black/50 text-white text-xl active:scale-95" aria-label="الفلاش">
              {torch ? '🔦' : '💡'}
            </button>
          )}
        </>
      )}
      {state === 'starting' && <div className="absolute inset-0 flex items-center justify-center text-white text-sm">جاري تشغيل الكاميرا…</div>}
      {state !== 'running' && state !== 'starting' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center text-white text-sm leading-6 bg-gray-900">
          <div className="text-4xl">📷</div>
          <p>{msg[state]}</p>
          {(state === 'denied' || state === 'error') && (
            <button onClick={start} className="h-11 px-5 rounded-xl bg-white text-gray-900 font-bold active:scale-95">
              إعادة المحاولة
            </button>
          )}
        </div>
      )}
    </div>
  );
}
