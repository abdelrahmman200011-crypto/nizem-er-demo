import express, { Router } from 'express';
import { prisma, ah, fail } from '../lib/core.js';
import { requirePerm } from '../lib/auth.js';
import { audit } from '../lib/ledger.js';
import { imagesDir, isSafeImageName, listImageFiles, saveUploadedImage, imageFilePath, imageExists, MAX_IMAGE_BYTES } from '../lib/images.js';
import fs from 'node:fs';

export const imagesRouter = Router();

/** عرض ملف صورة (يتطلب تسجيل الدخول). صورة مفقودة → 404 والواجهة تعرض أيقونة بديلة */
imagesRouter.get('/product-images/file/:name', (req, res) => {
  const name = req.params.name;
  if (!isSafeImageName(name) || !fs.existsSync(imageFilePath(name))) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(name, { root: imagesDir(), dotfiles: 'deny' });
});

/** مكتبة الصور: كل الصور في المجلد (المرفوعة والمضافة يدويًا) مع المنتجات التي تستخدمها */
imagesRouter.get(
  '/product-images',
  requirePerm('products.manage'),
  ah(async (_req, res) => {
    const files = listImageFiles();
    const used = await prisma.product.findMany({ where: { imagePath: { not: null } }, select: { id: true, name: true, imagePath: true } });
    const byFile = new Map<string, { id: number; name: string }[]>();
    for (const p of used) byFile.set(p.imagePath!, [...(byFile.get(p.imagePath!) ?? []), { id: p.id, name: p.name }]);
    const present = new Set(files.map((f) => f.fileName));
    const missing = [...byFile.entries()].filter(([f]) => !present.has(f)).map(([fileName, products]) => ({ fileName, products }));
    res.json({
      folder: imagesDir(),
      canOpenFolder: typeof (globalThis as any).__nizemOpenPath === 'function',
      maxBytes: MAX_IMAGE_BYTES,
      files: files.map((f) => ({ ...f, products: byFile.get(f.fileName) ?? [] })),
      missing,
    });
  }),
);

/** رفع صورة: جسم الطلب هو بيانات الملف الخام، والاسم الأصلي في ?name= */
imagesRouter.post(
  '/product-images',
  requirePerm('products.manage'),
  express.raw({ type: () => true, limit: MAX_IMAGE_BYTES + 1024 }),
  ah(async (req, res) => {
    const original = String(req.query.name ?? '');
    let r;
    try {
      r = saveUploadedImage(req.body as Buffer, original);
    } catch (e: any) {
      return fail(400, e.message);
    }
    await audit(prisma, req.user!.id, 'UPLOAD_IMAGE', 'product_image', null, { fileName: r.fileName, original, size: r.size });
    res.json(r);
  }),
);

/** حذف ملف صورة — فقط إن لم يكن مستخدمًا في أي منتج */
imagesRouter.delete(
  '/product-images/:name',
  requirePerm('products.manage'),
  ah(async (req, res) => {
    const name = req.params.name;
    if (!isSafeImageName(name)) fail(400, 'اسم ملف غير صالح');
    const users = await prisma.product.findMany({ where: { imagePath: name }, select: { name: true } });
    if (users.length) fail(409, `الصورة مستخدمة في: ${users.map((u) => u.name).join('، ')} — أزلها من المنتج أولًا`);
    if (!imageExists(name)) fail(404, 'الملف غير موجود');
    fs.unlinkSync(imageFilePath(name));
    await audit(prisma, req.user!.id, 'DELETE_IMAGE', 'product_image', null, { fileName: name });
    res.json({ ok: true });
  }),
);

/** فتح مجلد الصور في مستكشف ويندوز (نسخة سطح المكتب فقط) */
imagesRouter.post(
  '/product-images/open-folder',
  requirePerm('products.manage'),
  ah(async (_req, res) => {
    const open = (globalThis as any).__nizemOpenPath as ((p: string) => Promise<string>) | undefined;
    if (!open) fail(501, `افتح هذا المجلد يدويًا: ${imagesDir()}`);
    const err = await open!(imagesDir());
    if (err) fail(500, err);
    res.json({ ok: true });
  }),
);
