const { app, BrowserWindow, ipcMain, dialog } = require('electron');

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1000, height: 700, autoHideMenuBar: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  win.loadFile('index.html');
  const filters = [{ name: 'Spark code', extensions: ['spk'] }];
  ipcMain.handle('open', async () => (await dialog.showOpenDialog(win, { filters })).filePaths[0]);
  ipcMain.handle('saveAs', async () => (await dialog.showSaveDialog(win, { filters, defaultPath: 'untitled.spk' })).filePath);
});
app.on('window-all-closed', () => app.quit());
