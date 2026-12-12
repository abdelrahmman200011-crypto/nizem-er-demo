// تهيئة البيانات الأساسية (بدون مستخدمين) — آمنة لإعادة التشغيل.
// تُستدعى من سكربت seed ومن نسخة سطح المكتب عند كل تشغيل.
import { prisma, DEFAULT_SETTINGS } from './core.js';
import { PERMISSIONS } from './auth.js';
import { defaultColorFor } from './colors.js';

/** ينشئ الجداول من ملف SQL إن كانت قاعدة البيانات جديدة (SQLite فقط — نسخة سطح المكتب) */
export async function initSchemaIfNeeded(sql: string) {
  const rows = await prisma.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type='table' AND name='users'");
  if (rows.length) return false;
  const statements = sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);
  for (const st of statements) await prisma.$executeRawUnsafe(st);
  return true;
}

export async function seedBase() {
  // صلاحيات جديدة في إصدار أحدث: تُمنح للعامل مرة واحدة فقط عند ظهورها إن كانت من صلاحياته الافتراضية
  // (لو سحبها صاحب المحل بعد ذلك لا تعود)
  const newKeys: string[] = [];
  for (const p of PERMISSIONS) {
    if (!(await prisma.permission.findUnique({ where: { key: p.key } }))) newKeys.push(p.key);
    await prisma.permission.upsert({ where: { key: p.key }, create: { key: p.key, description: p.description, group: p.group }, update: { description: p.description, group: p.group } });
  }
  await prisma.role.upsert({ where: { name: 'owner' }, create: { name: 'owner', displayName: 'صاحب المحل' }, update: {} });
  const empExisting = await prisma.role.findUnique({ where: { name: 'employee' } });
  const employee = empExisting ?? (await prisma.role.create({ data: { name: 'employee', displayName: 'العامل' } }));
  if (empExisting) {
    const grant = PERMISSIONS.filter((p) => p.employeeDefault && newKeys.includes(p.key) && newKeys.length < PERMISSIONS.length).map((p) => p.key);
    const perms = await prisma.permission.findMany({ where: { key: { in: grant } } });
    for (const p of perms) await prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: employee.id, permissionId: p.id } }, create: { roleId: employee.id, permissionId: p.id }, update: {} });
  }
  if (!empExisting) {
    const perms = await prisma.permission.findMany({ where: { key: { in: PERMISSIONS.filter((p) => p.employeeDefault).map((p) => p.key) } } });
    await prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId: employee.id, permissionId: p.id })) });
  }

  for (const name of ['قطعة', 'عبوة', 'كرتونة', 'كيلو', 'لتر']) await prisma.unit.upsert({ where: { name }, create: { name }, update: {} });

  if ((await prisma.cashbox.count()) === 0) {
    const cash = await prisma.cashbox.create({ data: { name: 'الخزينة الرئيسية (نقدي)', isCash: true } });
    const bank = await prisma.cashbox.create({ data: { name: 'البنك والمحافظ الإلكترونية', isCash: false } });
    await prisma.paymentMethod.createMany({
      data: [
        { name: 'نقدي', code: 'cash', cashboxId: cash.id },
        { name: 'بطاقة', code: 'card', cashboxId: bank.id },
        { name: 'تحويل بنكي', code: 'bank_transfer', cashboxId: bank.id },
        { name: 'محفظة إلكترونية', code: 'wallet', cashboxId: bank.id },
      ],
    });
  }
  for (const name of ['إيجار', 'كهرباء ومياه', 'نقل وشحن', 'أجور', 'صيانة', 'أخرى']) {
    await prisma.expenseCategory.upsert({ where: { name }, create: { name }, update: {} });
  }
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    await prisma.setting.upsert({ where: { settingKey: k }, create: { settingKey: k, settingValue: v }, update: {} });
  }
  if ((await prisma.category.count()) === 0) {
    for (const name of ['منظفات ملابس', 'منظفات أطباق', 'منظفات أرضيات وأسطح', 'معطرات', 'مناديل وورقيات', 'أدوات نظافة', 'عناية شخصية']) {
      await prisma.category.create({ data: { name, color: defaultColorFor(name) } });
    }
  }
}
