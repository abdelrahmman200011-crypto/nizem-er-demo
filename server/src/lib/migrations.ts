// ترقيات قاعدة البيانات للنسخ المثبتة (SQLite) — تُشغَّل عند بدء البرنامج.
// كل ترقية: إضافية فقط (أعمدة اختيارية)، آمنة لإعادة التشغيل، وتُؤخذ نسخة من ملف القاعدة قبلها.
// لـ PostgreSQL: استخدم ملفات prisma/sql-migrations/*.up.sql و *.down.sql.
import fs from 'node:fs';
import path from 'node:path';
import { prisma } from './core.js';
import { defaultColorFor } from './colors.js';

const isPostgres = () => (process.env.DATABASE_URL ?? '').startsWith('postgres');

async function hasColumn(table: string, column: string) {
  if (isPostgres()) {
    const r = await prisma.$queryRawUnsafe<unknown[]>(
      `SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`,
      table,
      column,
    );
    return r.length > 0;
  }
  const cols = await prisma.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${table}")`);
  return cols.some((c) => c.name === column);
}

async function hasTable(table: string) {
  if (isPostgres()) {
    const r = await prisma.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM information_schema.tables WHERE table_name = $1`, table);
    return r.length > 0;
  }
  const r = await prisma.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, table);
  return r.length > 0;
}

interface Migration {
  id: string;
  description: string;
  pending: () => Promise<boolean>;
  up: () => Promise<void>;
}

const MIGRATIONS: Migration[] = [
  {
    id: '001_category_color_product_image',
    description: 'لون التصنيف وصورة المنتج (أعمدة اختيارية)',
    pending: async () => !(await hasColumn('categories', 'color')) || !(await hasColumn('products', 'imagePath')),
    up: async () => {
      if (!(await hasColumn('categories', 'color'))) await prisma.$executeRawUnsafe(`ALTER TABLE "categories" ADD COLUMN "color" TEXT`);
      if (!(await hasColumn('products', 'imagePath'))) await prisma.$executeRawUnsafe(`ALTER TABLE "products" ADD COLUMN "imagePath" TEXT`);
    },
  },
  {
    id: '002_user_sessions',
    description: 'جدول جلسات الدخول لكل جهاز (جدول جديد فقط)',
    pending: async () => !(await hasTable('user_sessions')),
    up: async () => {
      const ts = isPostgres() ? 'TIMESTAMP(3)' : 'DATETIME';
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "user_sessions" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "userId" INTEGER NOT NULL,
        "deviceName" TEXT NOT NULL,
        "userAgent" TEXT,
        "ip" TEXT,
        "createdAt" ${ts} NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "lastSeenAt" ${ts} NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "expiresAt" ${ts} NOT NULL,
        "revokedAt" ${ts},
        "revokedBy" INTEGER,
        CONSTRAINT "user_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "user_sessions_userId_idx" ON "user_sessions"("userId")`);
    },
  },
  {
    id: '003_product_barcodes',
    description: 'باركودات إضافية للمنتج (جدول جديد فقط)',
    pending: async () => !(await hasTable('product_barcodes')),
    up: async () => {
      const pg = isPostgres();
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "product_barcodes" (
        "id" ${pg ? 'SERIAL' : 'INTEGER'} NOT NULL PRIMARY KEY${pg ? '' : ' AUTOINCREMENT'},
        "productId" INTEGER NOT NULL,
        "code" TEXT NOT NULL,
        "createdBy" INTEGER,
        "createdAt" ${pg ? 'TIMESTAMP(3)' : 'DATETIME'} NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "product_barcodes_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )`);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "product_barcodes_code_key" ON "product_barcodes"("code")`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "product_barcodes_productId_idx" ON "product_barcodes"("productId")`);
    },
  },
  {
    id: '004_stock_count_tracking',
    description: 'من عدّ كل صنف ومتى، وإرسال الجرد للاعتماد (أعمدة اختيارية)',
    pending: async () => !(await hasColumn('stock_count_items', 'countedAt')) || !(await hasColumn('stock_counts', 'submittedAt')),
    up: async () => {
      const ts = isPostgres() ? 'TIMESTAMP(3)' : 'DATETIME';
      const add = async (t: string, c: string, type: string) => {
        if (!(await hasColumn(t, c))) await prisma.$executeRawUnsafe(`ALTER TABLE "${t}" ADD COLUMN "${c}" ${type}`);
      };
      await add('stock_count_items', 'countedBy', 'INTEGER');
      await add('stock_count_items', 'countedAt', ts);
      await add('stock_counts', 'submittedBy', 'INTEGER');
      await add('stock_counts', 'submittedAt', ts);
    },
  },
  {
    id: '005_shop_warehouse_packages',
    description: 'المحل والمخزن، وعبوات المنتج (كرتونة/قطعة) — الرصيد الحالي يُعتبر في المحل',
    pending: async () => !(await hasColumn('products', 'shopQty')) || !(await hasTable('product_packages')) || !(await hasTable('warehouse_stock')),
    up: async () => {
      const pg = isPostgres();
      const ts = pg ? 'TIMESTAMP(3)' : 'DATETIME';
      const real = pg ? 'DOUBLE PRECISION' : 'REAL';
      const pk = pg ? '"id" SERIAL NOT NULL PRIMARY KEY' : '"id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT';
      const add = async (t: string, c: string, type: string) => {
        if (!(await hasColumn(t, c))) await prisma.$executeRawUnsafe(`ALTER TABLE "${t}" ADD COLUMN "${c}" ${type}`);
      };
      const fresh = !(await hasColumn('products', 'shopQty'));
      await add('products', 'shopQty', `${real} NOT NULL DEFAULT 0`);
      await add('products', 'warehouseMinPacks', `${real} NOT NULL DEFAULT 0`);
      // كل الرصيد الحالي في المحل (المخزن يبدأ فارغًا)
      if (fresh) await prisma.$executeRawUnsafe(`UPDATE "products" SET "shopQty" = "stockQty"`);
      await add('stock_movements', 'location', `TEXT NOT NULL DEFAULT 'SHOP'`);
      await add('stock_movements', 'packSize', real);
      await add('stock_movements', 'packs', real);
      await add('sale_items', 'packageId', 'INTEGER');
      await add('sale_items', 'packName', 'TEXT');
      await add('sale_items', 'packSize', real);
      await add('sale_items', 'packs', real);
      await add('sale_items', 'location', `TEXT NOT NULL DEFAULT 'SHOP'`);
      await add('stock_counts', 'location', `TEXT NOT NULL DEFAULT 'SHOP'`);
      await add('stock_count_items', 'packSize', real);
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "product_packages" (
        ${pk},
        "productId" INTEGER NOT NULL,
        "name" TEXT NOT NULL,
        "pieces" ${real} NOT NULL,
        "supplierId" INTEGER,
        "barcode" TEXT,
        "sellPrice" ${real},
        "isActive" BOOLEAN NOT NULL DEFAULT ${pg ? 'true' : '1'},
        "createdAt" ${ts} NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "product_packages_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )`);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "product_packages_barcode_key" ON "product_packages"("barcode")`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "product_packages_productId_idx" ON "product_packages"("productId")`);
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "warehouse_stock" (
        ${pk},
        "productId" INTEGER NOT NULL,
        "packSize" ${real} NOT NULL,
        "packs" ${real} NOT NULL DEFAULT 0,
        CONSTRAINT "warehouse_stock_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )`);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "warehouse_stock_productId_packSize_key" ON "warehouse_stock"("productId", "packSize")`);
    },
  },
  {
    id: '006_purchase_packages',
    description: 'فاتورة المورد بالكرتونة وتوزيعها على المخزن والمحل، وخصم الفاتورة (أعمدة اختيارية)',
    pending: async () => !(await hasColumn('purchase_items', 'toWarehousePacks')) || !(await hasColumn('purchases', 'clientRef')),
    up: async () => {
      const real = isPostgres() ? 'DOUBLE PRECISION' : 'REAL';
      const add = async (t: string, c: string, type: string) => {
        if (!(await hasColumn(t, c))) await prisma.$executeRawUnsafe(`ALTER TABLE "${t}" ADD COLUMN "${c}" ${type}`);
      };
      await add('purchase_items', 'packSize', real);
      await add('purchase_items', 'packs', real);
      await add('purchase_items', 'packName', 'TEXT');
      await add('purchase_items', 'toWarehousePacks', `${real} NOT NULL DEFAULT 0`);
      await add('purchases', 'discount', `${real} NOT NULL DEFAULT 0`);
      await add('purchases', 'clientRef', 'TEXT');
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "purchases_clientRef_key" ON "purchases"("clientRef")`);
    },
  },
  {
    id: '007_invoice_ai',
    description: 'قراءة فاتورة المندوب بالذكاء الاصطناعي: سجل القراءات، ذاكرة أسماء المورد، والمفاتيح المشفرة (جداول جديدة فقط)',
    pending: async () => !(await hasTable('invoice_scans')) || !(await hasTable('supplier_item_map')) || !(await hasTable('app_secrets')),
    up: async () => {
      const pg = isPostgres();
      const ts = pg ? 'TIMESTAMP(3)' : 'DATETIME';
      const real = pg ? 'DOUBLE PRECISION' : 'REAL';
      const pk = pg ? '"id" SERIAL NOT NULL PRIMARY KEY' : '"id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT';
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "invoice_scans" (
        ${pk},
        "status" TEXT NOT NULL DEFAULT 'PROCESSING',
        "supplierId" INTEGER,
        "pages" TEXT NOT NULL,
        "provider" TEXT,
        "model" TEXT,
        "result" TEXT,
        "raw" TEXT,
        "error" TEXT,
        "ms" INTEGER,
        "purchaseId" INTEGER,
        "userId" INTEGER NOT NULL,
        "createdAt" ${ts} NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "supplier_item_map" (
        ${pk},
        "supplierId" INTEGER NOT NULL,
        "nameKey" TEXT NOT NULL,
        "rawName" TEXT NOT NULL,
        "productId" INTEGER NOT NULL,
        "packSize" ${real},
        "packName" TEXT,
        "uses" INTEGER NOT NULL DEFAULT 1,
        "updatedAt" ${ts} NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
      await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "supplier_item_map_supplierId_nameKey_key" ON "supplier_item_map"("supplierId", "nameKey")`);
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "app_secrets" (
        "key" TEXT NOT NULL PRIMARY KEY,
        "value" TEXT NOT NULL,
        "updatedAt" ${ts} NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
    },
  },
  {
    id: '008_user_tips',
    description: 'الشروحات اللي كل مستخدم شافها (عمود اختياري)',
    pending: async () => !(await hasColumn('users', 'seenTips')),
    up: async () => {
      await prisma.$executeRawUnsafe(`ALTER TABLE "users" ADD COLUMN "seenTips" TEXT`);
    },
  },
  {
    id: '009_purchase_wh_size',
    description: 'تخزين القطع في المخزن (فكة أو مجمعة في عبوات) من فاتورة المورد (عمود اختياري)',
    pending: async () => !(await hasColumn('purchase_items', 'whPackSize')),
    up: async () => {
      await prisma.$executeRawUnsafe(`ALTER TABLE "purchase_items" ADD COLUMN "whPackSize" ${isPostgres() ? 'DOUBLE PRECISION' : 'REAL'}`);
    },
  },
  {
    id: '010_wholesale_and_roles',
    description: 'سعر الجملة وزبون الجملة (أعمدة اختيارية) + صلاحيات العامل حسب طريقة شغل المحل',
    pending: async () => !(await hasColumn('products', 'wholesalePrice')) || !(await hasColumn('customers', 'isWholesale')),
    up: async () => {
      const pg = isPostgres();
      if (!(await hasColumn('products', 'wholesalePrice'))) await prisma.$executeRawUnsafe(`ALTER TABLE "products" ADD COLUMN "wholesalePrice" ${pg ? 'DOUBLE PRECISION' : 'REAL'}`);
      if (!(await hasColumn('customers', 'isWholesale'))) await prisma.$executeRawUnsafe(`ALTER TABLE "customers" ADD COLUMN "isWholesale" BOOLEAN NOT NULL DEFAULT ${pg ? 'false' : '0'}`);
      // صلاحيات العامل حسب إجابات صاحب المحل: ينقل من المخزن لوحده، ويرجّع للزبون، لكن الخصم لازم يرجع للمالك
      const emp = await prisma.role.findUnique({ where: { name: 'employee' } });
      if (!emp) return;
      for (const key of ['inventory.transfer', 'sales.return']) {
        const p = await prisma.permission.findUnique({ where: { key } });
        if (p) await prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: emp.id, permissionId: p.id } }, create: { roleId: emp.id, permissionId: p.id }, update: {} });
      }
      const disc = await prisma.permission.findUnique({ where: { key: 'sales.discount' } });
      if (disc) await prisma.rolePermission.deleteMany({ where: { roleId: emp.id, permissionId: disc.id } });
    },
  },
];

/** يملأ ألوان التصنيفات الموجودة التي ليس لها لون (لا يغيّر لونًا اختاره المستخدم) */
async function fillCategoryColors() {
  const cats = await prisma.category.findMany({ where: { color: null } });
  for (const c of cats) await prisma.category.update({ where: { id: c.id }, data: { color: defaultColorFor(c.name) } });
}

function sqliteFile(): string | null {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.startsWith('file:')) return null;
  const p = url.slice(5);
  // المسارات النسبية في Prisma تُحسب من مجلد prisma
  return path.isAbsolute(p) ? p : path.resolve('prisma', p);
}

export async function runMigrations(log: (msg: string) => void = console.log) {
  const pending: Migration[] = [];
  for (const m of MIGRATIONS) if (await m.pending()) pending.push(m);
  if (pending.length) {
    const file = sqliteFile();
    if (file && fs.existsSync(file)) {
      const bak = `${file}.before-${pending[0].id}.bak`;
      if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);
      log(`نسخة من قاعدة البيانات قبل الترقية: ${bak}`);
    }
    for (const m of pending) {
      await m.up();
      log(`✔ ترقية قاعدة البيانات: ${m.id} — ${m.description}`);
    }
  }
  await fillCategoryColors();
  return pending.map((m) => m.id);
}
