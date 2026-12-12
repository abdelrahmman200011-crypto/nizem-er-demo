import fs from 'node:fs';
import path from 'node:path';
import { prisma, getSettings, bool } from './core.js';
import { backupImages } from './images.js';

// ترتيب الجداول: الآباء أولًا (للاستعادة)، والحذف بالعكس
export const MODELS = [
  'role', 'permission', 'rolePermission', 'user', 'category', 'unit', 'product', 'productUnit', 'productBarcode', 'productPackage', 'warehouseStock', 'invoiceScan', 'supplierItemMap',
  'cashbox', 'paymentMethod', 'customer', 'supplier', 'expenseCategory', 'setting', 'counter',
  'sale', 'saleItem', 'salesPayment', 'salesReturn', 'salesReturnItem',
  'purchase', 'purchaseItem', 'purchaseReturn', 'purchaseReturnItem',
  'supplierPayment', 'supplierProductPrice', 'supplierTransaction',
  'customerTransaction', 'customerPayment', 'cashTransaction', 'expense', 'cashSession',
  'stockMovement', 'stockAdjustment', 'stockCount', 'stockCountItem',
  'approvalRequest', 'notification', 'auditLog',
] as const;

// أسماء الجداول الفعلية (لإعادة ضبط التسلسل في PostgreSQL بعد الاستعادة)
const TABLES: Record<string, string> = {
  role: 'roles', permission: 'permissions', user: 'users', category: 'categories', unit: 'units', product: 'products', productUnit: 'product_units', productBarcode: 'product_barcodes', productPackage: 'product_packages', warehouseStock: 'warehouse_stock', invoiceScan: 'invoice_scans', supplierItemMap: 'supplier_item_map',
  cashbox: 'cashboxes', paymentMethod: 'payment_methods', customer: 'customers', supplier: 'suppliers', expenseCategory: 'expense_categories', setting: 'settings',
  sale: 'sales', saleItem: 'sale_items', salesPayment: 'sales_payments', salesReturn: 'sales_returns', salesReturnItem: 'sales_return_items',
  purchase: 'purchases', purchaseItem: 'purchase_items', purchaseReturn: 'purchase_returns', purchaseReturnItem: 'purchase_return_items',
  supplierPayment: 'supplier_payments', supplierProductPrice: 'supplier_product_prices', supplierTransaction: 'supplier_transactions',
  customerTransaction: 'customer_transactions', customerPayment: 'customer_payments', cashTransaction: 'cash_transactions', expense: 'expenses', cashSession: 'cash_sessions',
  stockMovement: 'stock_movements', stockAdjustment: 'stock_adjustments', stockCount: 'stock_counts', stockCountItem: 'stock_count_items',
  approvalRequest: 'approval_requests', notification: 'notifications', auditLog: 'audit_logs',
};

export const backupDir = () => path.resolve(process.env.BACKUP_DIR || './backups');

function stamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** نسخة احتياطية كاملة بصيغة JSON — مستقلة عن نوع قاعدة البيانات (SQLite أو PostgreSQL) */
export async function createBackup(reason: 'manual' | 'auto' | 'pre-restore' = 'manual') {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const fileName = `nizem-backup-${stamp()}-${reason}.json`;
  const full = path.join(dir, fileName);
  try {
    const data: Record<string, unknown[]> = {};
    for (const m of MODELS) data[m] = await (prisma as any)[m].findMany();
    const json = JSON.stringify({ app: 'Nizem ER', version: 1, createdAt: new Date().toISOString(), data });
    fs.writeFileSync(full, json, 'utf8');
    // صور المنتجات ملفات منفصلة: تُنسخ الجديدة منها بجانب النسخة الاحتياطية
    try {
      backupImages(dir);
    } catch (e) {
      console.error('image backup failed', e);
    }
    const size = fs.statSync(full).size;
    await prisma.backupLog.create({ data: { status: 'SUCCESS', storageLocation: dir, fileName, sizeBytes: size, message: reason } });
    await applyRetention();
    return { fileName, size };
  } catch (e: any) {
    await prisma.backupLog.create({ data: { status: 'FAILED', storageLocation: dir, fileName, message: String(e?.message ?? e) } });
    throw e;
  }
}

async function applyRetention() {
  const keep = Number((await getSettings()).backup_retention) || 30;
  const files = listBackupFiles();
  for (const f of files.slice(keep)) fs.unlinkSync(path.join(backupDir(), f.fileName));
}

export function listBackupFiles() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^nizem-backup-.*\.json$/.test(f))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { fileName: f, size: st.size, createdAt: st.mtime };
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export function safeBackupPath(fileName: string) {
  if (!/^nizem-backup-[\w-]+\.json$/.test(fileName)) throw new Error('اسم ملف غير صالح');
  return path.join(backupDir(), fileName);
}

const DATE_FIELDS = /(At|Date|date)$/;
function revive(row: any) {
  const out: any = {};
  for (const [k, v] of Object.entries(row)) out[k] = typeof v === 'string' && DATE_FIELDS.test(k) && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v) : v;
  return out;
}

/** استعادة كاملة: تؤخذ نسخة احتياطية من الوضع الحالي أولًا، ثم تُستبدل كل البيانات في معاملة واحدة */
export async function restoreBackup(payload: any) {
  if (payload?.app !== 'Nizem ER' || !payload?.data) throw new Error('الملف ليس نسخة احتياطية صالحة من Nizem ER');
  await createBackup('pre-restore');
  await prisma.$transaction(
    async (tx) => {
      // جلسات الدخول لا تدخل في النسخ الاحتياطي؛ الاستعادة تُخرج كل الأجهزة (يسجّلون الدخول من جديد)
      await tx.userSession.deleteMany();
      for (const m of [...MODELS].reverse()) await (tx as any)[m].deleteMany();
      for (const m of MODELS) {
        const rows = (payload.data[m] ?? []).map(revive);
        for (let i = 0; i < rows.length; i += 500) {
          if (rows.length) await (tx as any)[m].createMany({ data: rows.slice(i, i + 500) });
        }
      }
    },
    { timeout: 300000, maxWait: 20000 },
  );
  if ((process.env.DATABASE_URL ?? '').startsWith('postgres')) {
    for (const [m, table] of Object.entries(TABLES)) {
      await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"${table}"','id'), COALESCE((SELECT MAX(id) FROM "${table}"),0)+1, false)`).catch(() => undefined);
      void m;
    }
  }
}

/** فحص يومي: نسخة تلقائية + تنبيهات انتهاء الصلاحية */
export function startScheduler() {
  const tick = async () => {
    try {
      const s = await getSettings();
      if (bool(s.auto_backup_enabled)) {
        const last = await prisma.backupLog.findFirst({ where: { status: 'SUCCESS' }, orderBy: { backupDate: 'desc' } });
        if (!last || Date.now() - last.backupDate.getTime() > 24 * 3600 * 1000) {
          await createBackup('auto');
          console.log('✔ نسخة احتياطية تلقائية');
        }
      }
      await expiryCheck(Number(s.expiry_alert_days) || 30);
    } catch (e) {
      console.error('Scheduler error', e);
      await prisma.notification.create({ data: { type: 'BACKUP', title: 'فشل النسخ الاحتياطي التلقائي', message: String((e as any)?.message ?? e), audience: 'owner' } }).catch(() => undefined);
    }
  };
  setTimeout(tick, 10_000);
  setInterval(tick, 60 * 60 * 1000);
}

async function expiryCheck(days: number) {
  const limit = new Date(Date.now() + days * 86400000);
  const products = await prisma.product.findMany({ where: { isActive: true, stockQty: { gt: 0 }, expiryDate: { not: null, lte: limit } } });
  for (const p of products) {
    const exists = await prisma.notification.findFirst({ where: { type: 'EXPIRY', entityId: p.id, isRead: false } });
    if (exists) continue;
    const expired = p.expiryDate! < new Date();
    await prisma.notification.create({
      data: { type: 'EXPIRY', title: expired ? 'منتج منتهي الصلاحية' : 'صلاحية منتج تقترب من الانتهاء', message: `«${p.name}» — تاريخ الصلاحية ${p.expiryDate!.toLocaleDateString('ar-EG')} — الكمية ${p.stockQty}`, entityType: 'product', entityId: p.id },
    });
  }
}
