-- Nizem ER — فاتورة المورد بالكرتونة وتوزيعها على المخزن والمحل
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "packSize" DOUBLE PRECISION;
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "packs" DOUBLE PRECISION;
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "packName" TEXT;
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "toWarehousePacks" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "discount" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "clientRef" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "purchases_clientRef_key" ON "purchases"("clientRef");
