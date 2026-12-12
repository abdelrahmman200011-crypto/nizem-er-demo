-- Nizem ER — حجم التخزين في المخزن لسطر الشراء
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "whPackSize" DOUBLE PRECISION;
