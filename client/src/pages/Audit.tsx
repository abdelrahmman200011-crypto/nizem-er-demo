import { useState } from 'react';
import { qs } from '../api';
import { Card, DateRange, daysAgo, Empty, ExportButtons, fdt, PageHeader, Select, Spinner, today, useFetch } from '../ui';

export const ACT: Record<string, string> = { SESSION_REVOKE: 'إنهاء جلسة جهاز', SESSION_REVOKE_OTHERS: 'خروج من الأجهزة الأخرى', SETUP: 'إعداد البرنامج', LOGIN: 'دخول', LOGIN_FAILED: 'محاولة دخول فاشلة', CREATE: 'إنشاء', UPDATE: 'تعديل', DELETE: 'حذف', CANCEL: 'إلغاء', VOID: 'إلغاء', APPROVE: 'اعتماد', REJECT: 'رفض', RECEIVE: 'استلام', REQUEST_CANCEL: 'طلب إلغاء', ADJUST_STOCK: 'تسوية مخزون', CLOSE_DAY: 'إغلاق يوم', BACKUP: 'نسخة احتياطية', RESTORE: 'استعادة', CHANGE_PASSWORD: 'تغيير كلمة المرور', UPDATE_PERMISSIONS: 'تعديل الصلاحيات', UPDATE_RESET_PASSWORD: 'إعادة تعيين كلمة مرور', WITHDRAWAL: 'سحب شخصي', DEPOSIT: 'إيداع', TRANSFER: 'تحويل', RESET_OWNER_PASSWORD: 'إعادة تعيين كلمة مرور المالك' };
export const ENT: Record<string, string> = { sale: 'فاتورة بيع', sales_return: 'مرتجع مبيعات', purchase: 'مشتريات', purchase_return: 'مرتجع مشتريات', product: 'منتج', category: 'تصنيف', customer: 'عميل', customer_payment: 'تحصيل', supplier: 'مورد', supplier_payment: 'سداد مورد', expense: 'مصروف', cashbox: 'خزينة', cash_session: 'إغلاق يوم', user: 'مستخدم', role: 'صلاحيات', settings: 'إعدادات', stock_count: 'جرد', approval: 'طلب موافقة', system: 'النظام', supplier_price: 'عرض سعر', payment_method: 'طريقة دفع' };

export default function Audit() {
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(today());
  const [entity, setEntity] = useState('');
  const { data: users } = useFetch<any[]>('/users');
  const [userId, setUserId] = useState('');
  const { data, loading } = useFetch<any[]>(`/audit${qs({ from, to, entityType: entity, userId })}`);
  const rows = (data ?? []).map((r) => ({ ...r, actionName: ACT[r.action] ?? r.action, entityName: ENT[r.entityType] ?? r.entityType, time: fdt(r.createdAt) }));
  return (
    <>
      <PageHeader title="سجل العمليات" sub="كل عملية مسجلة باسم من نفذها وتاريخها ووقتها — لا يمكن تعديل السجل أو حذفه" />
      <Card>
        <div className="flex flex-wrap gap-2 items-center justify-between p-3 border-b border-gray-100">
          <DateRange from={from} to={to} onChange={(f, t) => (setFrom(f), setTo(t))} />
          <div className="flex gap-2">
            <Select value={userId} onChange={(e) => setUserId(e.target.value)} className="!w-40"><option value="">كل المستخدمين</option>{users?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
            <Select value={entity} onChange={(e) => setEntity(e.target.value)} className="!w-40"><option value="">كل الأنواع</option>{Object.entries(ENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
            <ExportButtons filename="audit" rows={rows} columns={[{ key: 'time', label: 'الوقت' }, { key: 'userName', label: 'المستخدم' }, { key: 'actionName', label: 'العملية' }, { key: 'entityName', label: 'النوع' }, { key: 'entityId', label: 'الرقم' }, { key: 'details', label: 'التفاصيل' }]} />
          </div>
        </div>
        {loading && !data ? <Spinner /> : !rows.length ? <Empty /> : (
          <table className="tbl">
            <thead><tr><th>الوقت</th><th>المستخدم</th><th>العملية</th><th>النوع</th><th>الرقم</th><th>التفاصيل</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.action === 'LOGIN_FAILED' ? 'bg-red-50' : ''}>
                  <td className="text-gray-500 whitespace-nowrap">{r.time}</td>
                  <td>{r.userName}</td>
                  <td className="font-semibold">{r.actionName}</td>
                  <td>{r.entityName}</td>
                  <td className="num">{r.entityId ?? ''}</td>
                  <td className="text-xs text-gray-600 max-w-md truncate" title={r.details ?? ''} dir="auto">{r.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
