// Ekran tanlash oynasi (main jarayon): bir nechta ekran bo'lganda o'qituvchi qaysi birini ulashishni tanlaydi.
import { join } from 'node:path';
import { BrowserWindow, ipcMain } from 'electron';

type Screen = { id: string; name: string; thumbnail: string };

// Ochiq tanlash oynalari: bittasi boshqasining parent'i bo'lmasin.
const pickers = new Set<BrowserWindow>();

// Tanlangan ekran `id`si; bekor qilinsa yoki oyna tanlovsiz yopilsa `null`.
export function openScreenPicker(screens: Screen[]): Promise<string | null> {
  return new Promise((resolve) => {
    // Parent faqat ko'rinib turgan asosiy oyna: yashirin/minimallashgan parent'li modal oyna ko'rinmay qolishi mumkin (tray oqimi).
    const parent = BrowserWindow.getAllWindows().find((w) => !pickers.has(w) && w.isVisible() && !w.isMinimized());
    const win = new BrowserWindow({
      width: 560,
      height: 420,
      title: 'Ekranni tanlang',
      parent,
      modal: parent !== undefined,
      show: false,
      minimizable: false,
      maximizable: false,
      webPreferences: {
        preload: join(__dirname, 'picker-preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    win.setMenuBarVisibility(false);
    pickers.add(win);

    let done = false;
    // Ikki marta hal qilinmasin: tanlovdan keyin win.close() 'closed'ni ham chaqiradi.
    const finish = (id: string | null) => {
      if (done) return;
      done = true;
      pickers.delete(win);
      ipcMain.removeListener('picker:choose', onChoose);
      resolve(id);
      if (!win.isDestroyed()) win.close();
    };
    // Faqat shu oynaning xabari; id ro'yxatdagilardan biri bo'lishi shart.
    const onChoose = (event: Electron.IpcMainEvent, id: unknown) => {
      if (win.isDestroyed()) return;
      try {
        if (event.sender !== win.webContents) return;
        finish(typeof id === 'string' && screens.some((s) => s.id === id) ? id : null);
      } catch {
        finish(null);
      }
    };
    ipcMain.on('picker:choose', onChoose);
    win.on('closed', () => finish(null));
    // Renderer qulasa yoki qotsa, bo'sh oyna qolmasin.
    win.webContents.on('render-process-gone', () => finish(null));
    win.webContents.on('unresponsive', () => finish(null));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.once('did-finish-load', () => {
      if (win.isDestroyed()) return;
      win.webContents.send('picker:screens', screens);
      // Parent yo'q (tray) bo'lsa ham oyna ko'rinsin va fokusda bo'lsin.
      win.show();
      win.focus();
      if (!parent) win.setAlwaysOnTop(true);
    });
    win.loadFile(join(__dirname, 'renderer', 'picker.html')).catch(() => finish(null));
  });
}
