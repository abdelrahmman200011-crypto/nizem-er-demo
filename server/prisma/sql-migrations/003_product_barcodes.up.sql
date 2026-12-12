-- Nizem ER — باركودات إضافية للمنتج (جدول جديد فقط، لا يغيّر جدول المنتجات)
CREATE TABLE IF NOT EXISTS "product_barcodes" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "createdBy" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "product_barcodes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_barcodes_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "product_barcodes_code_key" ON "product_barcodes"("code");
CREATE INDEX IF NOT EXISTS "product_barcodes_productId_idx" ON "product_barcodes"("productId");
