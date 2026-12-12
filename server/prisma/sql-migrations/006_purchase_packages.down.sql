-- التراجع عن 006 (الفواتير وحركاتها لا تتأثر)
DROP INDEX IF EXISTS "purchases_clientRef_key";
ALTER TABLE "purchase_items" DROP COLUMN IF EXISTS "packSize";
ALTER TABLE "purchase_items" DROP COLUMN IF EXISTS "packs";
ALTER TABLE "purchase_items" DROP COLUMN IF EXISTS "packName";
ALTER TABLE "purchase_items" DROP COLUMN IF EXISTS "toWarehousePacks";
ALTER TABLE "purchases" DROP COLUMN IF EXISTS "discount";
ALTER TABLE "purchases" DROP COLUMN IF EXISTS "clientRef";
