import { escapeHtml as e, money, qty, fdt, printDocument } from './ui';

/** فاتورة حرارية (80 مم افتراضيًا) */
export function printReceipt(sale: any, s: Record<string, string>) {
  const width = Number(s.receipt_width_mm) || 80;
  const items = sale.items
    .map(
      (i: any) => `<tr><td>${e(i.productName)}<br><span class="muted">${i.packs ? `${qty(i.packs)} ${e(i.packName ?? 'كرتونة')} (${qty(i.packSize)}) × ${money(i.unitPrice * i.packSize)}` : `${qty(i.quantity)} × ${money(i.unitPrice)}`}${i.discount > 0 ? ` − خصم ${money(i.discount)}` : ''}</span></td><td class="n">${money(i.lineTotal)}</td></tr>`,
    )
    .join('');
  const pays = sale.payments.map((p: any) => `<tr><td>${e(p.method)}</td><td class="n">${money(p.amount)}</td></tr>`).join('');
  const html = `
    <div class="c"><h2>${e(s.shop_name)}</h2>
    ${s.shop_address ? `<div class="muted">${e(s.shop_address)}</div>` : ''}
    ${s.shop_phone ? `<div class="muted">هاتف: <span class="n">${e(s.shop_phone)}</span></div>` : ''}</div>
    <hr>
    <table><tr><td>فاتورة رقم</td><td class="n"><b>${e(sale.invoiceNumber)}</b></td></tr>
    <tr><td>التاريخ</td><td class="n">${e(fdt(sale.createdAt))}</td></tr>
    <tr><td>الكاشير</td><td class="n">${e(sale.userName)}</td></tr>
    ${sale.customerName ? `<tr><td>العميل</td><td class="n">${e(sale.customerName)}</td></tr>` : ''}</table>
    ${sale.status === 'CANCELLED' ? '<h2 class="c">*** فاتورة ملغاة ***</h2>' : ''}
    <hr>
    <table><thead><tr><th>الصنف</th><th class="n">القيمة</th></tr></thead><tbody>${items}</tbody></table>
    <table>
      <tr class="tot"><td>الإجمالي قبل الخصم</td><td class="n">${money(sale.subtotal)}</td></tr>
      ${sale.discount > 0 ? `<tr><td>خصم الفاتورة</td><td class="n">${money(sale.discount)}</td></tr>` : ''}
      ${sale.tax > 0 ? `<tr><td>ضريبة ${sale.taxRate}%</td><td class="n">${money(sale.tax)}</td></tr>` : ''}
      <tr class="tot"><td style="font-size:15px">الإجمالي</td><td class="n" style="font-size:15px">${money(sale.total)} ج.م</td></tr>
      ${pays}
      ${sale.due > 0 ? `<tr><td><b>المتبقي (آجل)</b></td><td class="n"><b>${money(sale.due)}</b></td></tr>` : ''}
      ${sale.change > 0 ? `<tr><td>الباقي للعميل</td><td class="n">${money(sale.change)}</td></tr>` : ''}
    </table>
    <hr><div class="c">${e(s.receipt_footer)}</div><div class="c muted" style="font-size:10px">Nizem ER</div>`;
  printDocument(html, { widthMm: width, title: sale.invoiceNumber });
}
