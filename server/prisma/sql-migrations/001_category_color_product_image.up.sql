-- Nizem ER — ترقية 001: لون التصنيف وصورة المنتج (PostgreSQL)
-- إضافية فقط: أعمدة اختيارية، لا حذف ولا تغيير علاقات.
BEGIN;
ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "color" TEXT;
ALTER TABLE "products"   ADD COLUMN IF NOT EXISTS "imagePath" TEXT;
-- ألوان افتراضية للتصنيفات الموجودة (لا تغيّر لونًا محددًا مسبقًا)
UPDATE "categories" SET "color" = CASE
  WHEN "name" LIKE '%أدوات%' THEN '#3b82f6'
  WHEN "name" LIKE '%عناية%' THEN '#10b981'
  WHEN "name" LIKE '%معطر%' THEN '#8b5cf6'
  WHEN "name" LIKE '%مناديل%' OR "name" LIKE '%ورق%' THEN '#f97316'
  WHEN "name" LIKE '%أطباق%' THEN '#06b6d4'
  WHEN "name" LIKE '%أرضيات%' OR "name" LIKE '%أسطح%' THEN '#ca8a04'
  WHEN "name" LIKE '%ملابس%' OR "name" LIKE '%غسيل%' THEN '#ec4899'
  ELSE '#64748b' END
WHERE "color" IS NULL;
COMMIT;
