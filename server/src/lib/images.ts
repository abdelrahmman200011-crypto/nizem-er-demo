// تخزين صور المنتجات كملفات محلية داخل مجلد بيانات البرنامج.
// قاعدة البيانات تحفظ اسم الملف فقط (مسار نسبي داخل هذا المجلد) — لا Base64 ولا روابط إنترنت.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp'] as const;
type Ext = (typeof IMAGE_EXTS)[number];

export const imagesDir = () => {
  const d = path.resolve(process.env.IMAGES_DIR || './data/product-images');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

const extOf = (name: string) => path.extname(name).slice(1).toLowerCase();
export const isImageName = (name: string) => (IMAGE_EXTS as readonly string[]).includes(extOf(name));

/** اسم ملف آمن: بدون مجلدات أو "..", وبامتداد صورة مسموح (يدعم الأسماء العربية والمسافات للصور المضافة يدويًا) */
export function isSafeImageName(name: unknown): name is string {
  if (typeof name !== 'string' || !name || name.length > 200) return false;
  if (name !== path.basename(name) || name.includes('..') || /[\\/:*?"<>|\x00-\x1f]/.test(name)) return false;
  return isImageName(name);
}

/** يحدد نوع الصورة الحقيقي من محتوى الملف (لا يُعتمد على الامتداد وحده) */
export function sniffImage(buf: Buffer): Ext | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export function imageFilePath(name: string) {
  return path.join(imagesDir(), name);
}
export const imageExists = (name: string) => isSafeImageName(name) && fs.existsSync(imageFilePath(name));

/** يحفظ صورة مرفوعة باسم فريد (يمنع تصادم الأسماء). يصغّرها إن أمكن لتسريع العرض على الأجهزة المتوسطة */
export function saveUploadedImage(buf: Buffer, originalName: string) {
  if (!buf?.length) throw new Error('الملف فارغ');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error(`حجم الصورة أكبر من ${MAX_IMAGE_BYTES / 1024 / 1024} ميجابايت`);
  const claimed = extOf(originalName || '');
  if (!(IMAGE_EXTS as readonly string[]).includes(claimed)) throw new Error('الصيغ المسموحة: PNG أو JPG أو JPEG أو WEBP');
  const real = sniffImage(buf);
  if (!real) throw new Error('الملف ليس صورة صالحة');
  const claimedNorm = claimed === 'jpeg' ? 'jpg' : claimed;
  if (claimedNorm !== real) throw new Error(`امتداد الملف (.${claimed}) لا يطابق محتواه (${real.toUpperCase()})`);

  let data = buf;
  let ext: string = real;
  // تصغير الصور الكبيرة عبر Electron (نسخة سطح المكتب). في نسخة الويب تُحفظ كما هي.
  const resize = (globalThis as any).__nizemResizeImage as ((b: Buffer) => Buffer | null) | undefined;
  // JPG فقط: تحويل PNG إلى JPG يفقد الخلفية الشفافة
  if (resize && buf.length > 150 * 1024 && real === 'jpg') {
    try {
      const out = resize(buf);
      if (out && out.length > 0 && out.length < buf.length) {
        data = out;
        ext = 'jpg';
      }
    } catch {
      /* نحتفظ بالأصل */
    }
  }

  const base =
    path
      .basename(originalName, path.extname(originalName))
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'product';
  let name = '';
  do {
    name = `${base}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}.${ext}`;
  } while (fs.existsSync(imageFilePath(name)));
  // كتابة ذرية: ملف مؤقت ثم إعادة تسمية — لا تبقى صورة نصف مكتوبة
  const tmp = imageFilePath(`.${name}.tmp`);
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, imageFilePath(name));
  return { fileName: name, size: data.length };
}

export function listImageFiles() {
  const dir = imagesDir();
  return fs
    .readdirSync(dir)
    .filter((f) => isSafeImageName(f) && !f.startsWith('.'))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { fileName: f, size: st.size, modifiedAt: st.mtime };
    })
    .sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime());
}

/** ينسخ الصور الجديدة إلى مجلد النسخ الاحتياطي (مرة واحدة لكل ملف) */
export function backupImages(backupRoot: string) {
  const src = imagesDir();
  const dst = path.join(backupRoot, 'product-images');
  fs.mkdirSync(dst, { recursive: true });
  let copied = 0;
  for (const f of listImageFiles()) {
    const to = path.join(dst, f.fileName);
    if (fs.existsSync(to) && fs.statSync(to).size === f.size) continue;
    fs.copyFileSync(path.join(src, f.fileName), to);
    copied++;
  }
  return copied;
}
