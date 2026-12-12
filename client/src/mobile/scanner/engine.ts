// محرك قراءة الباركود: قارئ الهاتف المدمج (BarcodeDetector — سريع جدًا على أندرويد)
// وإن لم يوجد (آيفون / بعض الأجهزة) نستخدم ZXing بالكامل داخل المتصفح بدون إنترنت.
// الأنواع: EAN-13 و EAN-8 و UPC-A و UPC-E و Code128.

export const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] as const;
export type Format = (typeof FORMATS)[number];

export interface Detection {
  code: string;
  format: Format | string;
}

export interface Engine {
  name: 'native' | 'zxing';
  detect(canvas: HTMLCanvasElement): Promise<Detection | null>;
}

/** رقم التحقق لـ EAN-8 / EAN-13 / UPC-A — null إن لم يكن من هذه الأنواع */
export function validCheckDigit(code: string) {
  if (!/^\d{8}$|^\d{12,13}$/.test(code)) return null;
  const digits = code.split('').map(Number);
  const check = digits.pop()!;
  let sum = 0;
  digits.reverse().forEach((d, i) => (sum += d * (i % 2 === 0 ? 3 : 1)));
  return (10 - (sum % 10)) % 10 === check;
}

/** قراءة مقبولة: أرقام EAN/UPC يجب أن يطابق رقم تحققها، وCode128 نص قابل للطباعة */
export function acceptable(d: Detection) {
  const code = d.code.trim();
  if (!code || code.length > 64) return false;
  if (String(d.format).startsWith('ean') || String(d.format).startsWith('upc')) {
    // UPC-E: بعض القارئات ترجع 8 أرقام كما هو مطبوع، وZXing يرجعه موسَّعًا (12/13 رقمًا)
    if (d.format === 'upc_e') return /^\d{6,8}$/.test(code) || validCheckDigit(code) === true;
    return validCheckDigit(code) === true;
  }
  return /^[\x20-\x7E]+$/.test(code);
}

let cached: Promise<Engine> | null = null;
let zx: Promise<Engine> | null = null;

export function getEngine(force?: 'zxing'): Promise<Engine> {
  if (force) return (zx ??= zxingEngine());
  cached ??= (async () => (await nativeEngine()) ?? (await (zx ??= zxingEngine())))();
  return cached;
}

async function nativeEngine(): Promise<Engine | null> {
  const BD = (window as any).BarcodeDetector;
  if (!BD) return null;
  try {
    const supported: string[] = await BD.getSupportedFormats();
    const formats = FORMATS.filter((f) => supported.includes(f));
    if (!formats.includes('ean_13') || !formats.includes('code_128')) return null;
    const detector = new BD({ formats });
    return {
      name: 'native',
      async detect(canvas) {
        const found = await detector.detect(canvas);
        const best = found.find((b: any) => b.rawValue);
        return best ? { code: String(best.rawValue).trim(), format: best.format } : null;
      },
    };
  } catch {
    return null;
  }
}

// اسم النوع كما يرجعه ZXing (مثل "EAN-13" أو "EAN13") → اسمنا الموحّد
function formatName(f: string): Format | string {
  const k = f.toLowerCase().replace(/[^a-z0-9]/g, '');
  return ({ ean13: 'ean_13', ean8: 'ean_8', upca: 'upc_a', upce: 'upc_e', code128: 'code_128' } as Record<string, Format>)[k] ?? f;
}

async function zxingEngine(): Promise<Engine> {
  // ZXing (zxing-cpp عبر WebAssembly) — يُحمَّل عند الحاجة فقط ومن نفس الخادم (بدون إنترنت أو CDN)
  const [zx, wasm] = await Promise.all([import('zxing-wasm/reader'), import('zxing-wasm/reader/zxing_reader.wasm?url')]);
  await zx.prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasm.default : prefix + path) },
    fireImmediately: true,
  });
  const options = { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128'] as any, tryHarder: true, tryRotate: true, tryInvert: false, maxNumberOfSymbols: 1 };
  return {
    name: 'zxing',
    async detect(canvas) {
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const results = await zx.readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), options);
      const ok = results.find((r) => r.isValid && r.text);
      return ok ? { code: ok.text.trim(), format: formatName(String(ok.format)) } : null;
    },
  };
}

/** قراءة باركود من صورة (اختيار صورة من المعرض عند تعذّر الكاميرا) */
export async function detectInImage(file: Blob): Promise<Detection | null> {
  const bmp = await createImageBitmap(file);
  const engine = await getEngine();
  // نجرب الصورة كاملة بمقاسين، ثم الشريط الأوسط (حيث يكون الباركود غالبًا)
  const tries: [number, number, number, number, number][] = [
    [0, 0, bmp.width, bmp.height, 1600],
    [0, 0, bmp.width, bmp.height, 900],
    [0, bmp.height * 0.3, bmp.width, bmp.height * 0.4, 1200],
  ];
  for (const [sx, sy, sw, sh, maxW] of tries) {
    const scale = Math.min(1, maxW / sw);
    const c = document.createElement('canvas');
    c.width = Math.round(sw * scale);
    c.height = Math.round(sh * scale);
    c.getContext('2d', { willReadFrequently: true })!.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
    const d = await engine.detect(c);
    if (d && acceptable(d)) return d;
    if (engine.name === 'native') {
      // احتياط: لو القارئ المدمج لم يجد شيئًا نجرب ZXing
      const z = await (await getEngine('zxing')).detect(c);
      if (z && acceptable(z)) return z;
    }
  }
  return null;
}
