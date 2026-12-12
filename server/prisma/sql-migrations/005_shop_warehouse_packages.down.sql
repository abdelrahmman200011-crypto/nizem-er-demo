-- التراجع عن 005 (تحذير: يحذف رصيد المخزن والعبوات — انقل الكراتين للمحل أولًا)
DROP TABLE IF EXISTS "warehouse_stock";
DROP TABLE IF EXISTS "product_packages";
ALTER TABLE "products" DROP COLUMN IF EXISTS "shopQty";
ALTER TABLE "products" DROP COLUMN IF EXISTS "warehouseMinPacks";
ALTER TABLE "stock_movements" DROP COLUMN IF EXISTS "location";
ALTER TABLE "stock_movements" DROP COLUMN IF EXISTS "packSize";
ALTER TABLE "stock_movements" DROP COLUMN IF EXISTS "packs";
ALTER TABLE "sale_items" DROP COLUMN IF EXISTS "packageId";
ALTER TABLE "sale_items" DROP COLUMN IF EXISTS "packName";
ALTER TABLE "sale_items" DROP COLUMN IF EXISTS "packSize";
ALTER TABLE "sale_items" DROP COLUMN IF EXISTS "packs";
ALTER TABLE "sale_items" DROP COLUMN IF EXISTS "location";
ALTER TABLE "stock_counts" DROP COLUMN IF EXISTS "location";
ALTER TABLE "stock_count_items" DROP COLUMN IF EXISTS "packSize";
