import { useAuth } from './auth';
import { Button, Empty, escapeHtml as e, fdt, money, Money, printDocument } from './ui';

/** كشف حساب (عميل أو مورد) مع رصيد جارٍ وطباعة A4 */
export function Statement({ title, party, rows, balance, debitLabel, creditLabel, balanceLabel }: { title: string; party: any; rows: any[]; balance: number; debitLabel: string; creditLabel: string; balanceLabel: string }) {
  const { settings } = useAuth();
  const print = () => {
    const body = rows
      .map((r) => `<tr><td>${e(fdt(r.createdAt))}</td><td>${e(r.typeName)}</td><td>${e(r.note ?? '')}</td><td class="n">${r.debit ? money(r.debit) : ''}</td><td class="n">${r.credit ? money(r.credit) : ''}</td><td class="n">${money(r.balance)}</td></tr>`)
      .join('');
    printDocument(
      `<div class="a4"><h2>${e(settings.shop_name)}</h2><h3>${e(title)}: ${e(party.name)}</h3>
      <div class="muted">${party.phone ? `هاتف: ${e(party.phone)} — ` : ''}تاريخ الطباعة: ${e(fdt(new Date()))}</div><br>
      <table><thead><tr><th>التاريخ</th><th>البيان</th><th>ملاحظات</th><th>${debitLabel}</th><th>${creditLabel}</th><th>الرصيد</th></tr></thead><tbody>${body}</tbody></table>
      <h3>${balanceLabel}: <span class="n">${money(balance)}</span> ج.م</h3></div>`,
      { title },
    );
  };
  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center">
        <div className="text-lg">
          {balanceLabel}: <Money v={balance} className="font-extrabold text-xl" />
        </div>
        <Button variant="outline" size="sm" onClick={print}>🖨 طباعة كشف الحساب</Button>
      </div>
      {!rows.length ? <Empty>لا توجد حركات</Empty> : (
        <div className="max-h-[50vh] overflow-y-auto">
          <table className="tbl">
            <thead><tr><th>التاريخ</th><th>البيان</th><th>ملاحظات</th><th>{debitLabel}</th><th>{creditLabel}</th><th>الرصيد</th><th>المستخدم</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="text-gray-500 whitespace-nowrap">{fdt(r.createdAt)}</td>
                  <td>{r.typeName}</td>
                  <td className="text-xs">{r.note}</td>
                  <td>{r.debit ? <Money v={r.debit} cur={false} /> : ''}</td>
                  <td>{r.credit ? <Money v={r.credit} cur={false} /> : ''}</td>
                  <td><Money v={r.balance} cur={false} className="font-semibold" /></td>
                  <td className="text-xs">{r.userName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
