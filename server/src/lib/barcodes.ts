// البحث بالباركود: الباركود الأساسي للمنتج + الباركودات الإضافية + الكود الداخلي (SKU).
// UPC-A (12 رقمًا) و EAN-13 بصفر في أوله هما نفس المنتج — بعض الكاميرات تقرأ هذا وبعضها ذاك.
import { prisma, fail, Tx } from './core.js';

type Db = Tx | typeof prisma;

export function normalizeCode(raw: unknown) {
  return String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)) // أرقام عربية
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s‎‏]/g, '')
    .trim();
}

/** UPC-E (8 أرقام كما تُطبع على العبوات الصغيرة) → UPC-A (12 رقمًا) حسب قواعد GS1 */
export function expandUPCE(e: string) {
  if (!/^[01]\d{7}$/.test(e)) return null;
  const [ns, d, c] = [e[0], e.slice(1, 7), e[7]];
  const last = d[5];
  let body: string;
  if ('012'.includes(last)) body = d.slice(0, 2) + last + '0000' + d.slice(2, 5);
  else if (last === '3') body = d.slice(0, 3) + '00000' + d.slice(3, 5);
  else if (last === '4') body = d.slice(0, 4) + '00000' + d[4];
  else body = d.slice(0, 5) + '0000' + last;
  return ns + body + c;
}

/** UPC-A → UPC-E إن كان قابلًا للضغط (العكس تمامًا) */
export function compressUPCA(a: string) {
  if (!/^[01]\d{11}$/.test(a)) return null;
  const [ns, m, p, c] = [a[0], a.slice(1, 6), a.slice(6, 11), a[11]];
  let d: string | null = null;
  if (m.endsWith('00') && '012'.includes(m[2]) && p.startsWith('00')) d = m.slice(0, 2) + p.slice(2) + m[2];
  else if (m.endsWith('00') && p.startsWith('000')) d = m.slice(0, 3) + p.slice(3) + '3';
  else if (m.endsWith('0') && p.startsWith('0000')) d = m.slice(0, 4) + p[4] + '4';
  else if (p.startsWith('0000') && '56789'.includes(p[4])) d = m + p[4];
  if (!d) return null;
  const e = ns + d + c;
  return expandUPCE(e) === a ? e : null;
}

/** كل الصيغ المكافئة لنفس الباركود: EAN-13 بصفر ↔ UPC-A ↔ UPC-E */
export function codeVariants(code: string) {
  const out = new Set([code]);
  const upca = /^\d{12}$/.test(code) ? code : /^0\d{12}$/.test(code) ? code.slice(1) : /^[01]\d{7}$/.test(code) ? expandUPCE(code) : null;
  if (upca) {
    out.add(upca);
    out.add('0' + upca);
    const e = compressUPCA(upca);
    if (e) out.add(e);
  }
  return [...out];
}

/** رقم التحقق لـ EAN-8 / EAN-13 / UPC-A — يكشف القراءة الخاطئة */
export function validCheckDigit(code: string) {
  if (!/^\d{8}$|^\d{12,13}$/.test(code)) return null; // ليس من هذه الأنواع (مثل Code128)
  const digits = code.split('').map(Number);
  const check = digits.pop()!;
  let sum = 0;
  digits.reverse().forEach((d, i) => (sum += d * (i % 2 === 0 ? 3 : 1)));
  return (10 - (sum % 10)) % 10 === check;
}

export const productInclude = {
  category: true,
  unit: true,
  extraBarcodes: { orderBy: { id: 'asc' as const } },
  packages: { where: { isActive: true }, orderBy: { pieces: 'asc' as const } },
  warehouseStock: { orderBy: { packSize: 'asc' as const } },
};

export async function findProductByCode(db: Db, code: string) {
  const variants = codeVariants(code);
  const direct = await db.product.findFirst({ where: { OR: [{ barcode: { in: variants } }, { sku: code }] }, include: productInclude });
  if (direct) return { product: direct, matchedBy: direct.barcode && variants.includes(direct.barcode) ? 'barcode' : 'sku' };
  const extra = await db.productBarcode.findFirst({ where: { code: { in: variants } }, include: { product: { include: productInclude } } });
  if (extra) return { product: extra.product, matchedBy: 'extra' };
  // باركود الكرتونة نفسها → المنتج + العبوة
  const pkg = await db.productPackage.findFirst({ where: { barcode: { in: variants }, isActive: true }, include: { product: { include: productInclude } } });
  if (pkg) return { product: pkg.product, matchedBy: 'package', package: { id: pkg.id, name: pkg.name, pieces: pkg.pieces, sellPrice: pkg.sellPrice } };
  return null;
}

/** يتأكد أن الباركود غير مستخدم لمنتج آخر (أساسي أو إضافي) */
export async function assertCodeFree(db: Db, code: string, productId?: number, packageId?: number) {
  const variants = codeVariants(code);
  const p = await db.product.findFirst({ where: { barcode: { in: variants }, ...(productId ? { NOT: { id: productId } } : {}) }, select: { name: true } });
  if (p) fail(409, `الباركود ${code} مستخدم للمنتج «${p.name}»`, 'BARCODE_TAKEN');
  const x = await db.productBarcode.findFirst({ where: { code: { in: variants }, ...(productId ? { NOT: { productId } } : {}) }, include: { product: { select: { name: true } } } });
  if (x) fail(409, `الباركود ${code} مستخدم للمنتج «${x.product.name}»`, 'BARCODE_TAKEN');
  const pk = await db.productPackage.findFirst({ where: { barcode: { in: variants }, isActive: true, ...(packageId ? { NOT: { id: packageId } } : {}) }, include: { product: { select: { name: true } } } });
  if (pk) fail(409, `الباركود ${code} مستخدم لـ«${pk.name}» من المنتج «${pk.product.name}»`, 'BARCODE_TAKEN');
}
