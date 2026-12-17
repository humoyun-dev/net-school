// Unix'da Companion'ni helper emas, foydalanuvchi sessiyasi ishga tushiradi: o'z-o'zini yangilash ilova papkasini
// almashtirganda eski jarayon yangi fayllar bilan aralashib qoladi. Papka inode'i boshlanishdagidan farq qilsa
// (almashtirildi) `onReplaced` bir marta chaqiriladi; papka vaqtincha yo'q (`stat` null) bo'lsa e'tibor berilmaydi.
const CHECK_MS = 60_000;

export function watchAppReplaced(opts: {
  path: string;
  stat: (p: string) => { ino: number } | null;
  every: (ms: number, fn: () => void) => () => void;
  onReplaced: () => void;
}): () => void {
  const initial = opts.stat(opts.path)?.ino;
  let fired = false;
  return opts.every(CHECK_MS, () => {
    const ino = opts.stat(opts.path)?.ino;
    if (fired || initial === undefined || ino === undefined || ino === initial) return;
    fired = true;
    opts.onReplaced();
  });
}
