'use strict';

/**
 * Renders build/icon.svg to build/icon.png (512) and build/icon.ico (16-256, PNG entries).
 * Run with Electron, it uses Chromium to rasterize the SVG:  npx electron scripts/make-icon.js
 */

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const svgPath = path.join(root, 'build', 'icon.svg');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

function buildIco(pngs) {
    const header = Buffer.alloc(6);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(pngs.length, 4);
    const dir = Buffer.alloc(16 * pngs.length);
    let offset = 6 + dir.length;
    pngs.forEach(({ size, data }, i) => {
        const o = i * 16;
        dir.writeUInt8(size >= 256 ? 0 : size, o);
        dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
        dir.writeUInt8(0, o + 2);
        dir.writeUInt8(0, o + 3);
        dir.writeUInt16LE(1, o + 4);
        dir.writeUInt16LE(32, o + 6);
        dir.writeUInt32LE(data.length, o + 8);
        dir.writeUInt32LE(offset, o + 12);
        offset += data.length;
    });
    return Buffer.concat([header, dir, ...pngs.map((p) => p.data)]);
}

app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
    await win.loadURL('data:text/html,<html><body></body></html>');
    const svg = fs.readFileSync(svgPath, 'utf8');
    const render = async (size) => {
        const dataUrl = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                const c = document.createElement('canvas');
                c.width = c.height = ${size};
                const ctx = c.getContext('2d');
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, 0, 0, ${size}, ${size});
                resolve(c.toDataURL('image/png'));
            };
            img.onerror = () => reject(new Error('svg load failed'));
            img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';
        })`);
        return Buffer.from(dataUrl.split(',')[1], 'base64');
    };
    fs.writeFileSync(path.join(root, 'build', 'icon.png'), await render(512));
    const pngs = [];
    for (const size of SIZES) {
        pngs.push({ size, data: await render(size) });
    }
    fs.writeFileSync(path.join(root, 'build', 'icon.ico'), buildIco(pngs));
    console.log('wrote build/icon.png and build/icon.ico');
    app.exit(0);
});
