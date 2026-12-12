// واتساب بدل الطابعة: الفاتورة كنص مرتب، والطلبية للمندوب، والملخص اليومي.
// الرابط بيفتح واتساب (الموبايل أو واتساب ويب/الديسكتوب) والرسالة مكتوبة جاهزة — المستخدم هو اللي يدوس إرسال.
import { money, qty, fdt } from './ui';

/** رقم مصري ← صيغة واتساب الدولية (01xxxxxxxxx ← 201xxxxxxxxx). فاضي لو الرقم مش واضح */
export function waPhone(raw: unknown): string {
  let d = String(raw ?? '')
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^01\d{9}$/.test(d)) return '2' + d;
  if (/^1\d{9}$/.test(d)) return '20' + d;
  if (/^201\d{9}$/.test(d)) return d;
  return d.length >= 10 && d.length <= 15 ? d : '';
}

export function waLink(phone: unknown, text: string) {
  const n = waPhone(phone);
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
}

export function openWhatsApp(phone: unknown, text: string) {
  window.open(waLink(phone, text), '_blank', 'noopener');
}

/** الفاتورة كرسالة */
export function saleText(sale: any, s: Record<string, string>) {
  const lines: string[] = [];
  lines.push(`🧾 *${s.shop_name || 'فاتورة'}*`);
  lines.push(`فاتورة رقم ${sale.invoiceNumber} — ${fdt(sale.createdAt)}`);
  if (sale.customerName) lines.push(`العميل: ${sale.customerName}`);
  if (sale.status === 'CANCELLED') lines.push('*** فاتورة ملغاة ***');
  lines.push('━━━━━━━━━━');
  for (const i of sale.items ?? []) {
    const q = i.packs ? `${qty(i.packs)} ${i.packName ?? 'كرتونة'}` : `${qty(i.quantity)}`;
    const unit = i.packs ? i.unitPrice * i.packSize : i.unitPrice;
    lines.push(`• ${i.productName}`);
    lines.push(`   ${q} × ${money(unit)} = ${money(i.lineTotal)}`);
  }
  lines.push('━━━━━━━━━━');
  if (sale.discount > 0) lines.push(`خصم: ${money(sale.discount)}`);
  if (sale.tax > 0) lines.push(`ضريبة: ${money(sale.tax)}`);
  lines.push(`*الإجمالي: ${money(sale.total)} ج.م*`);
  if (sale.paid != null && sale.due > 0) {
    lines.push(`المدفوع: ${money(sale.paid)}`);
    lines.push(`الباقي آجل: ${money(sale.due)}`);
  }
  if (sale.customerBalance != null && sale.customerBalance > 0.004) lines.push(`📒 إجمالي حسابك عندنا: ${money(sale.customerBalance)} ج.م`);
  if (s.receipt_footer) lines.push('', s.receipt_footer);
  if (s.shop_phone) lines.push(`📞 ${s.shop_phone}`);
  return lines.join('\n');
}
