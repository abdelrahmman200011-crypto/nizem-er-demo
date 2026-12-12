-- Nizem ER — تتبع الجرد من الموبايل (أعمدة اختيارية فقط)
ALTER TABLE "stock_count_items" ADD COLUMN IF NOT EXISTS "countedBy" INTEGER;
ALTER TABLE "stock_count_items" ADD COLUMN IF NOT EXISTS "countedAt" TIMESTAMP(3);
ALTER TABLE "stock_counts" ADD COLUMN IF NOT EXISTS "submittedBy" INTEGER;
ALTER TABLE "stock_counts" ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3);
