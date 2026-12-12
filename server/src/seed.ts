// تهيئة قاعدة البيانات: آمنة لإعادة التشغيل (لا تكرر البيانات ولا تغيّر كلمات المرور الموجودة)
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from './lib/core.js';
import { seedBase } from './lib/bootstrap.js';

const demo = process.argv.includes('--demo');

function randomPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(10), (b) => chars[b % chars.length]).join('');
}

async function main() {
  await seedBase();
  const employee = await prisma.role.findUniqueOrThrow({ where: { name: 'employee' } });

  // المستخدمون الأوليون — كلمات مرور عشوائية تُغيَّر إجباريًا عند أول دخول
  const creds: string[] = [];
  if ((await prisma.user.count()) === 0) {
    const ownerRole = await prisma.role.findUniqueOrThrow({ where: { name: 'owner' } });
    // وضع العرض التجريبي: كلمة مرور معروفة بدون إجبار على التغيير
    const demoPw = process.env.DEMO_PASSWORD;
    const ownerPw = demoPw || randomPassword();
    const empPw = demoPw || randomPassword();
    await prisma.user.create({ data: { name: 'صاحب المحل', username: 'owner', passwordHash: await bcrypt.hash(ownerPw, 10), roleId: ownerRole.id, mustChangePassword: !demoPw } });
    await prisma.user.create({ data: { name: 'العامل', username: 'cashier', passwordHash: await bcrypt.hash(empPw, 10), roleId: employee.id, discountLimitPercent: 5, mustChangePassword: !demoPw } });
    creds.push(`صاحب المحل  →  اسم المستخدم: owner    كلمة المرور: ${ownerPw}`);
    creds.push(`العامل      →  اسم المستخدم: cashier  كلمة المرور: ${empPw}`);
  }

  if (demo && (await prisma.product.count()) === 0) await seedDemo();

  if (creds.length && !process.env.DEMO_PASSWORD) {
    const dir = path.resolve('data');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'initial-credentials.txt');
    fs.writeFileSync(
      file,
      ['Nizem ER — بيانات الدخول الأولى', 'سيُطلب تغيير كلمة المرور عند أول دخول. احذف هذا الملف بعد ذلك.', '', ...creds, ''].join('\n'),
      'utf8',
    );
    console.log(`✔ تم إنشاء المستخدمين. بيانات الدخول الأولى محفوظة في: ${file}`);
  }
  console.log('✔ تمت تهيئة قاعدة البيانات');
}

async function seedDemo() {
  const cats = Object.fromEntries((await prisma.category.findMany()).map((c) => [c.name, c.id]));
  const unit = Object.fromEntries((await prisma.unit.findMany()).map((u) => [u.name, u.id]));
  const products = [
    ['مسحوق غسيل أوتوماتيك 2.5 كجم', 'منظفات ملابس', 'عبوة', 95, 120, 10, '6221031000011'],
    ['مسحوق غسيل يدوي 1 كجم', 'منظفات ملابس', 'عبوة', 38, 48, 15, '6221031000028'],
    ['سائل غسيل ملابس 3 لتر', 'منظفات ملابس', 'عبوة', 110, 140, 6, '6221031000035'],
    ['منعم ملابس 1 لتر', 'منظفات ملابس', 'عبوة', 30, 40, 10, null],
    ['سائل أطباق 1 لتر', 'منظفات أطباق', 'عبوة', 33, 45, 12, '6221031000042'],
    ['سائل أطباق 500 مل', 'منظفات أطباق', 'عبوة', 18, 25, 12, '6221031000059'],
    ['مطهر أرضيات 1 لتر', 'منظفات أرضيات وأسطح', 'عبوة', 43, 58, 8, '6221031000066'],
    ['كلور 1 لتر', 'منظفات أرضيات وأسطح', 'عبوة', 12, 18, 20, '6221031000073'],
    ['ملمع زجاج 500 مل', 'منظفات أرضيات وأسطح', 'عبوة', 28, 38, 5, null],
    ['معطر جو 300 مل', 'معطرات', 'قطعة', 40, 55, 6, '6221031000080'],
    ['مناديل مطبخ (رول)', 'مناديل وورقيات', 'قطعة', 15, 22, 20, '6221031000097'],
    ['إسفنج مطبخ (6 قطع)', 'أدوات نظافة', 'عبوة', 12, 20, 10, null],
  ] as const;
  for (const [name, cat, u, cost, price, min, barcode] of products) {
    const p = await prisma.product.create({
      data: { name, sku: `P${String((await prisma.product.count()) + 1).padStart(4, '0')}`, barcode, categoryId: cats[cat], unitId: unit[u], purchasePrice: cost, avgCost: cost, sellingPrice: price, minStock: min, stockQty: 0 },
    });
    void p;
  }
  await prisma.counter.upsert({ where: { name: 'sku' }, create: { name: 'sku', value: products.length }, update: { value: products.length } });
  await prisma.supplier.createMany({ data: [{ name: 'شركة النيل للمنظفات', phone: '01000000001' }, { name: 'مؤسسة الأمل للتوزيع', phone: '01000000002' }, { name: 'مخازن الدلتا', phone: '01000000003' }] });
  await prisma.customer.create({ data: { name: 'مطعم البركة', phone: '01100000001', creditEnabled: true, creditLimit: 5000 } });
  console.log('✔ بيانات تجريبية: 12 منتجًا و3 موردين وعميل واحد (المخزون صفر — سجّل فاتورة مشتريات للبدء)');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
