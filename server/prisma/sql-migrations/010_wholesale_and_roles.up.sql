-- Nizem ER — سعر الجملة وزبون الجملة
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "wholesalePrice" DOUBLE PRECISION;
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "isWholesale" BOOLEAN NOT NULL DEFAULT false;
-- صلاحيات العامل (عدّلها من شاشة الصلاحيات لو مختلفة عندك)
INSERT INTO "role_permissions" ("roleId","permissionId") SELECT r.id, p.id FROM "roles" r, "permissions" p WHERE r.name='employee' AND p.key IN ('inventory.transfer','sales.return') ON CONFLICT DO NOTHING;
DELETE FROM "role_permissions" WHERE "roleId" IN (SELECT id FROM "roles" WHERE name='employee') AND "permissionId" IN (SELECT id FROM "permissions" WHERE key='sales.discount');
