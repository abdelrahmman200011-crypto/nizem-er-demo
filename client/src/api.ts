// طبقة الاتصال بالخادم.
// قاعدة أساسية: لا تُعرض أي عملية كناجحة إلا إذا أكّد الخادم حفظها (رد 2xx).
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public data?: any) {
    super(message);
  }
}

export const OFFLINE_MSG = 'تعذّر الاتصال بالخادم — لم يتم حفظ العملية. تحقق من الإنترنت ثم أعد المحاولة.';

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      method: opts.method ?? 'GET',
      credentials: 'same-origin',
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    window.dispatchEvent(new CustomEvent('net:status', { detail: false }));
    throw new ApiError(0, OFFLINE_MSG, 'OFFLINE');
  }
  window.dispatchEvent(new CustomEvent('net:status', { detail: true }));
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/login')) window.dispatchEvent(new Event('auth:expired'));
    if (data?.code === 'MUST_CHANGE_PASSWORD') window.dispatchEvent(new Event('auth:must-change'));
    throw new ApiError(res.status, data?.error ?? `خطأ ${res.status} — لم يتم حفظ العملية`, data?.code, data?.data);
  }
  return data as T;
}

export const get = <T = any>(p: string) => api<T>(p);
export const post = <T = any>(p: string, body: unknown = {}) => api<T>(p, { method: 'POST', body });
export const put = <T = any>(p: string, body: unknown) => api<T>(p, { method: 'PUT', body });
export const del = <T = any>(p: string) => api<T>(p, { method: 'DELETE' });

export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_IMAGE_MB = 5;

/** رفع صورة منتج كملف خام (ليس Base64) — يعيد اسم الملف المحفوظ */
export async function uploadProductImage(file: File): Promise<{ fileName: string; size: number }> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!['png', 'jpg', 'jpeg', 'webp'].includes(ext)) throw new ApiError(400, 'الصيغ المسموحة: PNG أو JPG أو JPEG أو WEBP');
  if (file.size > MAX_IMAGE_MB * 1024 * 1024) throw new ApiError(400, `حجم الصورة أكبر من ${MAX_IMAGE_MB} ميجابايت`);
  let res: Response;
  try {
    res = await fetch(`/api/product-images?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
  } catch {
    throw new ApiError(0, OFFLINE_MSG, 'OFFLINE');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'تعذّر رفع الصورة');
  return data;
}
