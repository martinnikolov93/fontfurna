'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard } = require('electron');
const path = require('path');
const updater = require('./updater');

let win = null;

function createWindow() {
    win = new BrowserWindow({
        width: 1600,
        height: 940,
        minWidth: 1000,
        minHeight: 640,
        backgroundColor: '#5a5a5a',
        title: 'Bitmap Font',
        icon: path.join(__dirname, '..', 'build', 'icon.png'),
        webPreferences: {
            // Local desktop tool: the renderer reads/writes files directly through Node.
            nodeIntegration: true,
            contextIsolation: false,
            sandbox: false,
        },
    });
    win.removeMenu();
    win.loadFile(path.join(__dirname, 'index.html'));

    // Pass a png / settings file given on the command line: `npm start -- path/to/bitmap.png`
    const files = process.argv.slice(app.isPackaged ? 1 : 2).filter((a) => /\.(png|json|sbx|txt)$/i.test(a));
    win.webContents.on('did-finish-load', () => {
        if (files.length) {
            win.webContents.send('open-files', files.map((f) => path.resolve(f)));
        }
    });
    win.webContents.on('before-input-event', (e, input) => {
        if (input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))) {
            win.webContents.toggleDevTools();
        }
    });
}

ipcMain.handle('dialog:open', async (e, opts) => (await dialog.showOpenDialog(win, opts)).filePaths);
ipcMain.handle('dialog:save', async (e, opts) => (await dialog.showSaveDialog(win, opts)).filePath || null);
ipcMain.handle('shell:show', (e, file) => shell.showItemInFolder(file));
ipcMain.handle('app:userData', () => app.getPath('userData'));
ipcMain.handle('clipboard:write', (e, text) => clipboard.writeText(String(text)));
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('update:check', () => updater.check());
ipcMain.handle('update:install', (e) => updater.install((p) => e.sender.send('update:progress', p)));
ipcMain.handle('update:page', () => updater.openReleasePage());

Menu.setApplicationMenu(null);
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
