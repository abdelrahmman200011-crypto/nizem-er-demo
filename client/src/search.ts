// بحث عربي متسامح: «اريال» تلاقي «أريال»، «مكرونه» تلاقي «مكرونة»، «سايل» تلاقي «سائل»،
// والأرقام العربية زي الإنجليزي، والكلمات بأي ترتيب («لتر كلور» تلاقي «كلور 1 لتر»).
export function arNorm(s: unknown): string {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '') // تشكيل وتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\s+/g, ' ')
    .trim();
}

/** كل كلمة من البحث لازم تكون موجودة في أي حقل من الحقول */
export function matches(q: string, ...fields: unknown[]): boolean {
  const words = arNorm(q).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = fields.map(arNorm).join(' ');
  return words.every((w) => hay.includes(w));
}
