// ألوان التصنيفات الافتراضية في شاشة الكاشير — درجات هادئة.
// اللون المحفوظ في categories.color له الأولوية دائمًا.
export const FALLBACK_COLOR = '#64748b'; // رمادي مزرق للتصنيفات الجديدة

const RULES: { match: RegExp; color: string; label: string }[] = [
  { match: /أدوات/, color: '#3b82f6', label: 'أزرق' },
  { match: /عناية/, color: '#10b981', label: 'أخضر' },
  { match: /معطر/, color: '#8b5cf6', label: 'بنفسجي' },
  { match: /مناديل|ورق/, color: '#f97316', label: 'برتقالي' },
  { match: /أطباق|اطباق/, color: '#06b6d4', label: 'سماوي' },
  { match: /أرضيات|ارضيات|أسطح|اسطح/, color: '#ca8a04', label: 'ذهبي' },
  { match: /ملابس|غسيل/, color: '#ec4899', label: 'وردي' },
];

export function defaultColorFor(name: string | null | undefined): string {
  if (!name) return FALLBACK_COLOR;
  return RULES.find((r) => r.match.test(name))?.color ?? FALLBACK_COLOR;
}

export const resolveColor = (c: { color?: string | null; name?: string | null } | null | undefined) =>
  c ? c.color || defaultColorFor(c.name) : FALLBACK_COLOR;

export const isHexColor = (s: string) => /^#[0-9a-fA-F]{6}$/.test(s);
