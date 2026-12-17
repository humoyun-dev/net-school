// O'qituvchi desktop ilovasi (Electron) asosiy oynada qo'yadigan ko'prik; oddiy brauzerda yo'q.
interface Window {
  netschoolDesktop?: {
    sharing(on: boolean): void;
    onStop(cb: () => void): () => void;
  };
}
