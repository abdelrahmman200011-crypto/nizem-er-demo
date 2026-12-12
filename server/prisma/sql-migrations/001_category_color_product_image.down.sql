-- Nizem ER — تراجع عن ترقية 001 (PostgreSQL)
-- تحذير: يحذف ألوان التصنيفات وروابط الصور فقط. ملفات الصور نفسها لا تُمس.
BEGIN;
ALTER TABLE "products"   DROP COLUMN IF EXISTS "imagePath";
ALTER TABLE "categories" DROP COLUMN IF EXISTS "color";
COMMIT;
