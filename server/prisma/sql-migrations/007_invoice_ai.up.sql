-- Nizem ER — قراءة فاتورة المندوب بالذكاء الاصطناعي (جداول جديدة فقط)
CREATE TABLE IF NOT EXISTS "invoice_scans" (
    "id" SERIAL NOT NULL PRIMARY KEY,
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
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS "supplier_item_map" (
    "id" SERIAL NOT NULL PRIMARY KEY,
    "supplierId" INTEGER NOT NULL,
    "nameKey" TEXT NOT NULL,
    "rawName" TEXT NOT NULL,
    "productId" INTEGER NOT NULL,
    "packSize" DOUBLE PRECISION,
    "packName" TEXT,
    "uses" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_item_map_supplierId_nameKey_key" ON "supplier_item_map"("supplierId", "nameKey");
CREATE TABLE IF NOT EXISTS "app_secrets" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
