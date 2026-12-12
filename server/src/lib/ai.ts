// الاتصال بمزودي الذكاء الاصطناعي لقراءة صورة فاتورة المندوب: Google Gemini أو Groq.
// الموديلات بتتغير بسرعة، فالبرنامج يجيب قائمة الموديلات من المزود نفسه ويقترح الأنسب، والمالك يقدر يكتب أي اسم.
import { getSecret, setSecret } from './secrets.js';

export type Provider = 'gemini' | 'groq';
export const PROVIDERS: Provider[] = ['gemini', 'groq'];

const BASE = {
  gemini: () => (process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/$/, ''),
  groq: () => (process.env.GROQ_BASE || 'https://api.groq.com').replace(/\/$/, ''),
};
export const DEFAULT_MODEL: Record<Provider, string> = { gemini: 'gemini-4-hydrogen', groq: 'qwen/qwen3.8-27b' };
export const MAX_PAGES: Record<Provider, number> = { gemini: 6, groq: 3 };

export class AiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status = 502,
  ) {
    super(message);
  }
}

export async function aiConfig() {
  const provider = ((await getSecret('ai_provider')) as Provider | null) ?? 'gemini';
  const keys = { gemini: await getSecret('ai_key_gemini'), groq: await getSecret('ai_key_groq') };
  const models = { gemini: (await getSecret('ai_model_gemini')) || DEFAULT_MODEL.gemini, groq: (await getSecret('ai_model_groq')) || DEFAULT_MODEL.groq };
  return { provider: PROVIDERS.includes(provider) ? provider : 'gemini', keys, models };
}

export async function saveAiConfig(c: { provider?: Provider; keys?: Partial<Record<Provider, string | null>>; models?: Partial<Record<Provider, string | null>> }) {
  if (c.provider) await setSecret('ai_provider', c.provider);
  for (const p of PROVIDERS) {
    if (c.keys && p in c.keys) await setSecret(`ai_key_${p}`, c.keys[p]?.trim() || null);
    if (c.models && p in c.models) await setSecret(`ai_model_${p}`, c.models[p]?.trim() || null);
  }
}

async function call(url: string, init: RequestInit, timeoutMs = 90_000) {
  let r: Response;
  try {
    r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e: any) {
    if (e?.name === 'TimeoutError') throw new AiError('الذكاء الاصطناعي اتأخر في الرد — جرّب تاني أو صوّر صفحة أصغر', 'AI_TIMEOUT', 504);
    throw new AiError('مفيش اتصال بالإنترنت على لابتوب المحل — قراءة الصورة محتاجة نت (أو دخّل الفاتورة يدوي)', 'AI_OFFLINE', 503);
  }
  const text = await r.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* */
  }
  if (!r.ok) {
    const msg = data?.error?.message ?? data?.error ?? text.slice(0, 200);
    if (r.status === 401 || r.status === 403 || /API key not valid|invalid api key/i.test(String(msg))) throw new AiError('مفتاح الذكاء الاصطناعي غير صحيح أو انتهى — راجعه من الإعدادات', 'AI_BAD_KEY', 400);
    if (r.status === 429) throw new AiError('وصلت لحد الاستخدام عند المزود — استنى شوية أو غيّر المزود من الإعدادات', 'AI_RATE_LIMIT', 429);
    if (r.status === 404) throw new AiError(`الموديل غير متاح: ${String(msg).slice(0, 120)}`, 'AI_NO_MODEL', 404);
    throw new AiError(`خطأ من مزود الذكاء الاصطناعي (${r.status}): ${String(msg).slice(0, 200)}`, 'AI_ERROR', 502);
  }
  return data;
}

/** قائمة الموديلات من المزود نفسه (تختبر المفتاح كمان) + الموديل المقترح */
export async function listModels(provider: Provider, key: string) {
  if (provider === 'gemini') {
    const d = await call(`${BASE.gemini()}/v1beta/models?pageSize=200`, { headers: { 'x-goog-api-key': key } }, 20_000);
    const ids: string[] = (d?.models ?? []).map((m: any) => String(m.name ?? '').replace(/^models\//, '')).filter((n: string) => /gemini/i.test(n) && !/(embed|tts|image-gen|imagen|veo|audio|live)/i.test(n));
    return { models: ids, recommended: pickGemini(ids) };
  }
  const d = await call(`${BASE.groq()}/openai/v1/models`, { headers: { Authorization: `Bearer ${key}` } }, 20_000);
  const ids: string[] = (d?.data ?? []).map((m: any) => String(m.id)).filter((n: string) => !/(whisper|tts|guard|embed)/i.test(n));
  return { models: ids, recommended: pickGroq(ids) };
}

function pickGemini(ids: string[]) {
  if (ids.includes(DEFAULT_MODEL.gemini)) return DEFAULT_MODEL.gemini;
  // الأحدث غير «lite»: الخط اليدوي محتاج موديل قوي
  const ver = (n: string) => Number(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
  const good = ids.filter((n) => !/lite|thinking|exp|preview/i.test(n)).sort((a, b) => ver(b) - ver(a));
  return good[0] ?? ids[0] ?? DEFAULT_MODEL.gemini;
}
function pickGroq(ids: string[]) {
  const pref = [DEFAULT_MODEL.groq, ...ids.filter((n) => /qwen.*(vl|3\.\d)|vision|scout|maverick|muse/i.test(n))];
  return pref.find((p) => ids.includes(p)) ?? DEFAULT_MODEL.groq;
}

export const PROMPT = `أنت محاسب في محل منظفات في مصر. الصور المرفقة هي فاتورة مندوب/مورد (ممكن تكون مكتوبة بخط اليد، وممكن أكتر من صفحة لنفس الفاتورة).
استخرج كل سطور الأصناف بالظبط زي ما هي مكتوبة، ورجّع JSON فقط بالشكل ده (بدون أي كلام قبله أو بعده):
{
  "supplierName": "اسم الشركة/المورد كما هو مكتوب أو null",
  "invoiceNumber": "رقم الفاتورة أو null",
  "date": "التاريخ YYYY-MM-DD أو null",
  "items": [
    {
      "name": "اسم الصنف كما هو مكتوب بالحرف",
      "quantity": رقم,
      "unit": "الوحدة كما هي مكتوبة: كرتونة / علبة / دستة / بلاتة / شوال / باكو / قطعة ... أو null لو مش مكتوبة",
      "piecesPerUnit": عدد القطع في الوحدة لو مكتوب صراحة (مثل كرتونة 24) وإلا null,
      "unitPrice": سعر الوحدة رقم أو null,
      "lineTotal": إجمالي السطر رقم أو null,
      "confidence": رقم من 0 إلى 1 لمدى وضوح السطر
    }
  ],
  "subtotal": المجموع قبل الخصم أو null,
  "discount": الخصم أو null,
  "total": الإجمالي النهائي أو null,
  "paid": المدفوع لو مكتوب أو null
}
قواعد مهمة:
- الأرقام أرقام عادية (حوّل ٠١٢٣٤٥٦٧٨٩ لـ 0123456789)، بدون فواصل آلاف، والعلامة العشرية نقطة.
- لا تخترع أي رقم: لو رقم مش مقروء اكتب null وقلل confidence.
- لا تحسب ولا تصحح أي رقم بنفسك — انقل المكتوب فقط.
- تجاهل سطور الإجماليات والضرائب والتوقيعات وأي حاجة مش صنف.
- لو نفس الصنف متكرر في سطرين اكتبه سطرين.`;

/** يقرأ صفحات الفاتورة ويرجع JSON الموديل (قبل الفحص والمطابقة) */
export async function readInvoice(pagesB64: string[], opts?: { provider?: Provider }) {
  const cfg = await aiConfig();
  const provider = opts?.provider ?? cfg.provider;
  const key = cfg.keys[provider];
  if (!key) throw new AiError('مفتاح الذكاء الاصطناعي مش متسجل — من الإعدادات ← الذكاء الاصطناعي', 'AI_NO_KEY', 400);
  if (pagesB64.length > MAX_PAGES[provider]) throw new AiError(`${provider === 'groq' ? 'Groq' : 'Gemini'} يقرأ ${MAX_PAGES[provider]} صفحات بحد أقصى في الفاتورة الواحدة`, 'AI_TOO_MANY', 400);
  const model = cfg.models[provider];
  const t0 = Date.now();
  let text = '';
  if (provider === 'gemini') text = await gemini(key, model, pagesB64);
  else text = await groq(key, model, pagesB64);
  return { provider, model, ms: Date.now() - t0, text, json: parseJson(text) };
}

async function gemini(key: string, model: string, pages: string[]) {
  const headers = { 'content-type': 'application/json', 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' };
  // واجهة Interactions الجديدة، ولو مش متاحة نرجع لـ generateContent
  try {
    const d = await call(`${BASE.gemini()}/v1beta/interactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        input: [{ type: 'text', text: PROMPT }, ...pages.map((data) => ({ type: 'image', data, mime_type: 'image/jpeg' }))],
        response_format: { type: 'text', mime_type: 'application/json' },
      }),
    });
    const t = textFromGemini(d);
    if (t) return t;
  } catch (e) {
    if (!(e instanceof AiError) || (e.code !== 'AI_NO_MODEL' && e.code !== 'AI_ERROR')) throw e;
  }
  const d = await call(`${BASE.gemini()}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: PROMPT }, ...pages.map((data) => ({ inline_data: { mime_type: 'image/jpeg', data } }))] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
  });
  const t = textFromGemini(d);
  if (!t) throw new AiError('رد فاضي من Gemini — جرّب صورة أوضح', 'AI_EMPTY');
  return t;
}

function textFromGemini(d: any): string {
  const steps = (d?.steps ?? []).filter((s: any) => !s.type || s.type === 'model_output');
  const fromSteps = steps.flatMap((s: any) => (s.content ?? []).filter((c: any) => c.type === 'text' || typeof c.text === 'string').map((c: any) => c.text));
  if (fromSteps.length) return fromSteps.join('');
  const fromOutputs = (d?.outputs ?? []).map((o: any) => o.text).filter(Boolean);
  if (fromOutputs.length) return fromOutputs.join('');
  if (typeof d?.output_text === 'string') return d.output_text;
  return (d?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
}

async function groq(key: string, model: string, pages: string[]) {
  const d = await call(`${BASE.groq()}/openai/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, ...pages.map((b) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b}` } }))] }],
    }),
  });
  const t = d?.choices?.[0]?.message?.content;
  if (!t) throw new AiError('رد فاضي من Groq — جرّب صورة أوضح', 'AI_EMPTY');
  return String(t);
}

/** JSON من رد الموديل حتى لو لفّه في ```json ``` أو كتب كلام قبله */
export function parseJson(text: string): any {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(t.slice(a, b + 1));
      } catch {
        /* */
      }
    }
  }
  throw new AiError('الذكاء الاصطناعي رجّع رد مش مفهوم — جرّب تاني بصورة أوضح', 'AI_BAD_JSON');
}
