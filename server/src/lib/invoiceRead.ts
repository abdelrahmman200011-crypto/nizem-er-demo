// تحليل رد الذكاء الاصطناعي (بدون ذكاء — حسابات وقواعد ثابتة):
// 1) تنظيف الأرقام  2) فحص الحسابات (العدد × السعر = الإجمالي، والمجموع − الخصم = الإجمالي)
// 3) مطابقة كل سطر بمنتج: ذاكرة المورد ← تطابق الاسم ← بحث تقريبي (مع احترام الأحجام 1 لتر ≠ 3 لتر)
// 4) تحويل الوحدة: كرتونة/دستة/… → عدد القطع  5) فحص السعر مقابل آخر سعر وسعر البيع
import { prisma, r2, r3 } from './core.js';

// ───────── توحيد الكتابة العربية ─────────
const AR_DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

export function normalizeArabic(s: string) {
  return String(s ?? '')
    .replace(/[٠-٩۰-۹]/g, (d) => AR_DIGITS[d])
    .replace(/[ً-ْٰـ]/g, '') // التشكيل والتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    // \b لا يعمل مع الحروف العربية — حدود يدوية: بعد الوحدة مسافة أو نهاية أو رمز
    .replace(/(\d)\s*(كيلو جرام|كيلوجرام|كيلو|كجم|كج|ك|kg)(?=$|[^\p{L}])/gu, '$1كجم')
    .replace(/(\d)\s*(جرام|جرم|جم|gm|g)(?=$|[^\p{L}])/gu, '$1جم')
    .replace(/(\d)\s*(مللي لتر|ملي لتر|مللي|ملي|مل|ml)(?=$|[^\p{L}])/gu, '$1مل')
    .replace(/(\d)\s*(لتر|لتره|ليتر|ل|lt|l)(?=$|[^\p{L}])/gu, '$1لتر')
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP = new Set(['ال', 'و', 'من', 'في', 'عدد', 'صنف', 'جديد']);
function tokens(s: string) {
  const n = normalizeArabic(s);
  const sizes = n.match(/\d+(?:\.\d+)?(كجم|جم|مل|لتر)/g) ?? [];
  const words = n
    .replace(/\d+(?:\.\d+)?(كجم|جم|مل|لتر)/g, ' ')
    .split(' ')
    .map((w) => w.replace(/^ال(?=\S{3,})/, '')) // «المسحوق» = «مسحوق»
    .filter((w) => w.length > 1 && !STOP.has(w));
  return { words, sizes: sizes.map(sizeValue), text: n };
}
/** الحجم بوحدة موحدة (جم أو مل) عشان 1 لتر = 1000 مل */
function sizeValue(s: string) {
  const m = s.match(/^(\d+(?:\.\d+)?)(كجم|جم|مل|لتر)$/)!;
  const v = Number(m[1]);
  return m[2] === 'كجم' || m[2] === 'لتر' ? `${v * 1000}` : `${v}`;
}
function trigrams(s: string) {
  const t = ` ${s.replace(/\s+/g, ' ')} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}
const jaccard = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / (a.size + b.size - n);
};

/** درجة التشابه بين اسم المندوب واسم المنتج (0..1) */
export function similarity(a: string, b: string) {
  const A = tokens(a);
  const B = tokens(b);
  // تشابه الكلمات مع السماح بأخطاء بسيطة في الكلمة (حروف ناقصة)
  const wordScore = (() => {
    if (!A.words.length || !B.words.length) return 0;
    let hit = 0;
    for (const w of A.words) {
      const best = Math.max(...B.words.map((x) => (x === w ? 1 : x.startsWith(w) || w.startsWith(x) ? 0.85 : jaccard(trigrams(w), trigrams(x)) > 0.5 ? 0.7 : 0)));
      hit += best;
    }
    // أغلب الوزن لتغطية كلمات اسم المندوب (المندوب بيختصر: «فيري ليمون» = «سائل أطباق فيري ليمون»)
    return 0.75 * (hit / A.words.length) + 0.25 * (hit / B.words.length);
  })();
  let score = 0.6 * wordScore + 0.4 * jaccard(trigrams(A.text), trigrams(B.text));
  // الحجم: لو الاتنين فيهم حجم ومختلفين → نفس الاسم لكن منتج تاني (1 لتر غير 3 لتر)
  if (A.sizes.length && B.sizes.length) {
    if (A.sizes.some((s) => B.sizes.includes(s))) score = Math.min(1, score + 0.12);
    else score *= 0.3;
  }
  return Math.round(score * 1000) / 1000;
}

// ───────── الأرقام والوحدات ─────────
export function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v)
    .replace(/[٠-٩۰-۹]/g, (d) => AR_DIGITS[d])
    .replace(/٫/g, '.')
    .replace(/[,٬\s]/g, '')
    .replace(/[^\d.-]/g, '');
  if (!s || s === '.' || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

type UnitKind = 'piece' | 'pack' | 'unknown';
const PIECE_WORDS = ['قطعه', 'قطع', 'حبه', 'حبات', 'ق', 'pcs', 'pc', 'piece', 'عدد'];
const PACK_WORDS: Record<string, number | null> = { كرتونه: null, كرتون: null, كراتين: null, ك: null, ctn: null, carton: null, بلاته: null, بلاتات: null, شده: null, شوال: null, شكاره: null, باكو: null, باكت: null, بكت: null, علبه: null, رزمه: null, دسته: 12, دست: 12, dz: 12 };
export function unitKind(word: string | null | undefined): { kind: UnitKind; name: string | null; fixed: number | null } {
  const w = normalizeArabic(word ?? '');
  if (!w) return { kind: 'unknown', name: null, fixed: null };
  if (PIECE_WORDS.includes(w)) return { kind: 'piece', name: 'قطعة', fixed: null };
  const first = w.split(' ')[0];
  if (first in PACK_WORDS) return { kind: 'pack', name: (word ?? '').trim().split(/\s+/)[0] || 'كرتونة', fixed: PACK_WORDS[first] };
  return { kind: 'unknown', name: (word ?? '').trim() || null, fixed: null };
}

// ───────── التحليل الكامل ─────────
export interface ReadLine {
  rawName: string;
  unitWord: string | null;
  kind: 'piece' | 'pack';
  quantity: number | null;
  unitPrice: number | null;
  lineTotal: number | null;
  packSize: number | null;
  packName: string | null;
  productId: number | null;
  productName: string | null;
  sellingPrice: number | null;
  match: 'memory' | 'name' | 'fuzzy' | 'none';
  score: number;
  suggestions: { id: number; name: string; score: number }[];
  issues: string[];
  status: 'ok' | 'choose' | 'check';
  confidence: number | null;
  lastPieceCost: number | null;
}

export async function analyzeInvoice(ai: any, opts: { supplierId?: number | null }) {
  const items: any[] = Array.isArray(ai?.items) ? ai.items : [];
  const products = await prisma.product.findMany({ where: { isActive: true }, select: { id: true, name: true, sellingPrice: true, purchasePrice: true, packages: { where: { isActive: true }, select: { name: true, pieces: true, supplierId: true } } } });
  // المورد: المختار، أو أقرب مورد لاسم الورقة
  const suppliers = await prisma.supplier.findMany({ where: { isActive: true }, select: { id: true, name: true } });
  let supplierId = opts.supplierId ?? null;
  let supplierGuess: { id: number; name: string; score: number } | null = null;
  if (!supplierId && ai?.supplierName) {
    const best = suppliers.map((s) => ({ ...s, score: similarity(String(ai.supplierName), s.name) })).sort((a, b) => b.score - a.score)[0];
    if (best && best.score >= 0.55) {
      supplierGuess = best;
      supplierId = best.id;
    }
  }
  const memory = supplierId ? await prisma.supplierItemMap.findMany({ where: { supplierId } }) : [];
  const memMap = new Map(memory.map((m) => [m.nameKey, m]));
  const lastPrices = supplierId ? await prisma.supplierProductPrice.findMany({ where: { supplierId, source: 'PURCHASE' }, orderBy: { id: 'desc' }, take: 2000 }) : [];

  const lines: ReadLine[] = items
    .filter((i) => i && (i.name || i.quantity || i.lineTotal))
    .map((i) => {
      const rawName = String(i.name ?? '').trim() || 'صنف غير مقروء';
      const issues: string[] = [];
      let quantity = toNum(i.quantity);
      let unitPrice = toNum(i.unitPrice);
      let lineTotal = toNum(i.lineTotal);
      // فحص الحسابات (بدون ما نغيّر المكتوب — نقترح بس)
      if (quantity != null && unitPrice != null && lineTotal != null) {
        if (Math.abs(quantity * unitPrice - lineTotal) > Math.max(1, lineTotal * 0.01)) {
          const q2 = unitPrice ? lineTotal / unitPrice : null;
          const p2 = quantity ? lineTotal / quantity : null;
          if (q2 && Math.abs(q2 - Math.round(q2)) < 0.01) issues.push(`العدد × السعر ≠ الإجمالي (${quantity} × ${unitPrice} = ${r2(quantity * unitPrice)} مش ${lineTotal}) — يمكن العدد ${Math.round(q2)}؟`);
          else if (p2) issues.push(`العدد × السعر ≠ الإجمالي (${quantity} × ${unitPrice} = ${r2(quantity * unitPrice)} مش ${lineTotal}) — يمكن السعر ${r2(p2)}؟`);
          else issues.push('العدد × السعر ≠ الإجمالي — راجع السطر');
        }
      } else if (quantity != null && unitPrice == null && lineTotal != null && quantity > 0) {
        unitPrice = r2(lineTotal / quantity);
      } else if (quantity == null && unitPrice != null && lineTotal != null && unitPrice > 0) {
        quantity = r3(lineTotal / unitPrice);
        issues.push('العدد مش مقروء — اتحسب من الإجمالي ÷ السعر');
      } else if (lineTotal == null && quantity != null && unitPrice != null) {
        lineTotal = r2(quantity * unitPrice);
      }
      if (quantity == null) issues.push('العدد مش مقروء');
      if (unitPrice == null) issues.push('السعر مش مقروء');
      const conf = toNum(i.confidence);
      if (conf != null && conf < 0.6) issues.push('السطر مش واضح في الصورة — قارنه بالورقة');

      // المطابقة
      const key = normalizeArabic(rawName);
      const mem = memMap.get(key);
      let productId: number | null = null;
      let match: ReadLine['match'] = 'none';
      let score = 0;
      const ranked = products.map((p) => ({ id: p.id, name: p.name, score: normalizeArabic(p.name) === key ? 1 : similarity(rawName, p.name) })).sort((a, b) => b.score - a.score);
      if (mem && products.some((p) => p.id === mem.productId)) {
        productId = mem.productId;
        match = 'memory';
        score = 1;
      } else if (ranked[0]?.score === 1) {
        productId = ranked[0].id;
        match = 'name';
        score = 1;
      } else if (ranked[0] && ranked[0].score >= 0.8 && ranked[0].score - (ranked[1]?.score ?? 0) >= 0.15) {
        productId = ranked[0].id;
        match = 'fuzzy';
        score = ranked[0].score;
      }
      const product = products.find((p) => p.id === productId) ?? null;

      // الوحدة وعدد القطع
      const u = unitKind(i.unit);
      const written = toNum(i.piecesPerUnit);
      let kind: 'piece' | 'pack' = u.kind === 'pack' ? 'pack' : 'piece';
      let packSize: number | null = null;
      let packName: string | null = null;
      if (u.kind === 'unknown' && mem?.packSize) kind = 'pack'; // الوحدة مش مكتوبة لكن المورد ده بيجيبه كرتونة
      if (u.kind === 'unknown' && !mem?.packSize && !written && product?.packages.length && unitPrice != null && product.purchasePrice > 0 && unitPrice > product.purchasePrice * 2.5) {
        kind = 'pack'; // السعر أكبر بكتير من سعر القطعة → غالبًا كرتونة
        issues.push('الوحدة مش مكتوبة — السعر بيقول إنها كرتونة، اتأكد');
      }
      if (kind === 'pack') {
        packName = u.name && u.kind === 'pack' ? u.name : (mem?.packName ?? 'كرتونة');
        const supPkg = product?.packages.find((k) => k.supplierId === supplierId);
        const only = product && product.packages.length === 1 ? product.packages[0] : undefined;
        packSize = written && written >= 2 ? written : (mem?.packSize ?? u.fixed ?? supPkg?.pieces ?? only?.pieces ?? null);
        if (!packSize) issues.push(`«${packName}» فيها كام قطعة؟`);
        else if (written && mem?.packSize && written !== mem.packSize) issues.push(`المورد ده كان بيجيبها ${mem.packSize} قطعة — المكتوب ${written}`);
      }
      if (kind === 'pack' && quantity != null && Math.abs(quantity - Math.round(quantity)) > 1e-6) issues.push('عدد الكراتين مش رقم صحيح');

      // فحص السعر
      const pieceCost = unitPrice != null ? (kind === 'pack' ? (packSize ? unitPrice / packSize : null) : unitPrice) : null;
      const last = productId ? lastPrices.find((x) => x.productId === productId)?.price ?? product?.purchasePrice ?? null : null;
      if (product && pieceCost != null && pieceCost > product.sellingPrice + 0.001) issues.push(`تكلفة القطعة ${r2(pieceCost)} أعلى من سعر بيعها ${product.sellingPrice}`);
      else if (last && pieceCost != null && last > 0 && Math.abs(pieceCost - last) / last > 0.2) issues.push(`السعر اتغير ${Math.round(((pieceCost - last) / last) * 100)}% عن آخر مرة (${r2(last)} للقطعة)`);

      const status: ReadLine['status'] = !productId ? 'choose' : issues.length || (kind === 'pack' && !packSize) || quantity == null || unitPrice == null ? 'check' : 'ok';
      return {
        rawName,
        unitWord: i.unit ?? null,
        kind,
        quantity,
        unitPrice,
        lineTotal,
        packSize,
        packName,
        productId,
        productName: product?.name ?? null,
        sellingPrice: product?.sellingPrice ?? null,
        match,
        score,
        suggestions: ranked.filter((r) => r.score >= 0.3).slice(0, 3),
        issues,
        status,
        confidence: conf,
        lastPieceCost: last,
      };
    });

  // إجماليات الفاتورة
  const sum = r2(lines.reduce((a, l) => a + (l.lineTotal ?? (l.quantity != null && l.unitPrice != null ? l.quantity * l.unitPrice : 0)), 0));
  const discount = toNum(ai?.discount) ?? 0;
  const total = toNum(ai?.total);
  const totals = { linesSum: sum, discount, total, paid: toNum(ai?.paid), ok: total == null ? null : Math.abs(sum - discount - total) <= Math.max(1, total * 0.005) };
  const warnings: string[] = [];
  if (!lines.length) warnings.push('مفيش أصناف اتقرت من الصورة — صوّر الفاتورة كلها بوضوح');
  if (totals.ok === false) warnings.push(`مجموع السطور ${sum}${discount ? ` − خصم ${discount}` : ''} = ${r2(sum - discount)} مش زي إجمالي الورقة ${total} — في سطر ناقص أو رقم غلط`);
  const invoiceNumber = ai?.invoiceNumber ? String(ai.invoiceNumber).trim() : null;
  let duplicateOf: { id: number; internalNumber: string } | null = null;
  if (supplierId && invoiceNumber) {
    const dup = await prisma.purchase.findFirst({ where: { supplierId, invoiceNumber, status: { not: 'CANCELLED' } }, select: { id: true, internalNumber: true } });
    if (dup) {
      duplicateOf = dup;
      warnings.push(`الفاتورة رقم ${invoiceNumber} من نفس المورد متسجلة قبل كده (${dup.internalNumber})`);
    }
  }
  return {
    supplierId,
    supplierName: ai?.supplierName ? String(ai.supplierName) : null,
    supplierGuess,
    invoiceNumber,
    date: ai?.date ?? null,
    lines,
    totals,
    warnings,
    duplicateOf,
    summary: { lines: lines.length, ok: lines.filter((l) => l.status === 'ok').length, check: lines.filter((l) => l.status === 'check').length, choose: lines.filter((l) => l.status === 'choose').length },
  };
}

/** بعد تأكيد الفاتورة: نفتكر «اسم المندوب ← المنتج والحجم» للمرة الجاية */
export async function rememberLines(tx: any, supplierId: number, lines: { rawName?: string | null; productId: number; packSize?: number | null; packName?: string | null }[]) {
  for (const l of lines) {
    if (!l.rawName) continue;
    const nameKey = normalizeArabic(l.rawName);
    if (!nameKey) continue;
    await tx.supplierItemMap.upsert({
      where: { supplierId_nameKey: { supplierId, nameKey } },
      create: { supplierId, nameKey, rawName: l.rawName, productId: l.productId, packSize: l.packSize ?? null, packName: l.packName ?? null },
      update: { productId: l.productId, packSize: l.packSize ?? null, packName: l.packName ?? null, rawName: l.rawName, uses: { increment: 1 }, updatedAt: new Date() },
    });
  }
}
