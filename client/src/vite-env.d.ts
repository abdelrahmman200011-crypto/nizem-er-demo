// ملفات تُستورد كرابط (مثل ملف WebAssembly لقارئ الباركود) — Vite ينسخها لمجلد البناء
declare module '*?url' {
  const src: string;
  export default src;
}
