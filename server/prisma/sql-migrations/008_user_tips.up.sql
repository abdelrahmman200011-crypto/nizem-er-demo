-- Nizem ER — الشروحات اللي كل مستخدم شافها
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "seenTips" TEXT;
