// استعادة كلمة مرور المالك من على جهاز الخادم فقط:  npm run reset-owner
import 'dotenv/config';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/core.js';

const owner = await prisma.user.findFirst({ where: { role: { name: 'owner' } }, orderBy: { id: 'asc' } });
if (!owner) {
  console.error('لا يوجد مستخدم مالك');
  process.exit(1);
}
const pw = crypto.randomBytes(6).toString('base64url');
await prisma.user.update({ where: { id: owner.id }, data: { passwordHash: await bcrypt.hash(pw, 10), mustChangePassword: true, isActive: true } });
await prisma.auditLog.create({ data: { userId: null, action: 'RESET_OWNER_PASSWORD', entityType: 'user', entityId: owner.id, details: 'from server console' } });
console.log(`تمت إعادة تعيين كلمة مرور «${owner.username}». كلمة المرور المؤقتة: ${pw}`);
console.log('سيُطلب تغييرها عند أول دخول.');
await prisma.$disconnect();
