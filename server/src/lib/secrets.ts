// أسرار البرنامج (مفاتيح الذكاء الاصطناعي): مشفرة AES-256-GCM بمفتاح مشتق من سر الجهاز (secret.key)،
// في جدول منفصل لا يظهر في /settings ولا يدخل النسخ الاحتياطي، ولا تُرسل للمتصفح أبدًا (آخر 4 حروف فقط).
import crypto from 'node:crypto';
import { prisma } from './core.js';

const key = () => crypto.createHash('sha256').update(`nizem-secrets:${process.env.JWT_SECRET || 'dev-secret'}`).digest();

export function encrypt(plain: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}

export function decrypt(enc: string) {
  const [v, iv, tag, data] = enc.split(':');
  if (v !== 'v1') throw new Error('صيغة غير معروفة');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

export async function getSecret(k: string): Promise<string | null> {
  const row = await prisma.appSecret.findUnique({ where: { key: k } });
  if (!row) return null;
  try {
    return decrypt(row.value);
  } catch {
    return null; // سر الجهاز اتغير (نسخة مستعادة على جهاز تاني) — يلزم إدخال المفتاح من جديد
  }
}

export async function setSecret(k: string, value: string | null) {
  if (!value) {
    await prisma.appSecret.deleteMany({ where: { key: k } });
    return;
  }
  const v = encrypt(value);
  await prisma.appSecret.upsert({ where: { key: k }, create: { key: k, value: v }, update: { value: v, updatedAt: new Date() } });
}

