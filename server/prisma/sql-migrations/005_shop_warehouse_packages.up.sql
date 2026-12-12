-- Nizem ER — المحل والمخزن وعبوات المنتج. الرصيد الحالي كله يُعتبر في المحل.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "shopQty" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "warehouseMinPacks" DOUBLE PRECISION NOT NULL DEFAULT 0;
UPDATE "products" SET "shopQty" = "stockQty";
ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "location" TEXT NOT NULL DEFAULT 'SHOP';
ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "packSize" DOUBLE PRECISION;
ALTER TABLE "stock_movements" ADD COLUMN IF NOT EXISTS "packs" DOUBLE PRECISION;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "packageId" INTEGER;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "packName" TEXT;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "packSize" DOUBLE PRECISION;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "packs" DOUBLE PRECISION;
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "location" TEXT NOT NULL DEFAULT 'SHOP';
ALTER TABLE "stock_counts" ADD COLUMN IF NOT EXISTS "location" TEXT NOT NULL DEFAULT 'SHOP';
ALTER TABLE "stock_count_items" ADD COLUMN IF NOT EXISTS "packSize" DOUBLE PRECISION;
CREATE TABLE IF NOT EXISTS "product_packages" (
    "id" SERIAL NOT NULL PRIMARY KEY,
    "productId" INTEGER NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "name" TEXT NOT NULL,
    "pieces" DOUBLE PRECISION NOT NULL,
    "supplierId" INTEGER,
    "barcode" TEXT,
    "sellPrice" DOUBLE PRECISION,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "product_packages_barcode_key" ON "product_packages"("barcode");
CREATE INDEX IF NOT EXISTS "product_packages_productId_idx" ON "product_packages"("productId");
CREATE TABLE IF NOT EXISTS "warehouse_stock" (
    "id" SERIAL NOT NULL PRIMARY KEY,
    "productId" INTEGER NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "packSize" DOUBLE PRECISION NOT NULL,
    "packs" DOUBLE PRECISION NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS "warehouse_stock_productId_packSize_key" ON "warehouse_stock"("productId", "packSize");
