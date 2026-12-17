// Ekran tanlash oynasi (main jarayon): bir nechta ekran bo'lganda o'qituvchi qaysi birini ulashishni tanlaydi.
import { join } from 'node:path';
import { BrowserWindow, ipcMain } from 'electron';

type Screen = { id: string; name: string; thumbnail: string };

// Tanlangan ekran `id`si; bekor qilinsa yoki oyna tanlovsiz yopilsa `null`.
export function openScreenPicker(screens: Screen[]): Promise<string | null> {
  return new Promise((resolve) => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const win = new BrowserWindow({
      width: 560,
      height: 420,
      title: 'Ekranni tanlang',
      parent,
      modal: parent !== undefined,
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

    let done = false;
    // Ikki marta hal qilinmasin: tanlovdan keyin win.close() 'closed'ni ham chaqiradi.
    const finish = (id: string | null) => {
      if (done) return;
      done = true;
      ipcMain.removeListener('picker:choose', onChoose);
      resolve(id);
      if (!win.isDestroyed()) win.close();
    };
    // Faqat shu oynaning xabari; id ro'yxatdagilardan biri bo'lishi shart.
    const onChoose = (event: Electron.IpcMainEvent, id: unknown) => {
      if (event.sender !== win.webContents) return;
      finish(typeof id === 'string' && screens.some((s) => s.id === id) ? id : null);
    };
    ipcMain.on('picker:choose', onChoose);
    win.on('closed', () => finish(null));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.once('did-finish-load', () => win.webContents.send('picker:screens', screens));
    win.loadFile(join(__dirname, 'renderer', 'picker.html')).catch(() => finish(null));
  });
}
