-- التراجع عن 004 (الجرود نفسها وحركاتها لا تتأثر)
ALTER TABLE "stock_count_items" DROP COLUMN IF EXISTS "countedBy";
ALTER TABLE "stock_count_items" DROP COLUMN IF EXISTS "countedAt";
ALTER TABLE "stock_counts" DROP COLUMN IF EXISTS "submittedBy";
ALTER TABLE "stock_counts" DROP COLUMN IF EXISTS "submittedAt";
