'use strict';

/**
 * Renders build/icon.svg to build/icon.png (512) and build/icon.ico (16-256, PNG entries),
 * and build/splash.bmp: the picture the portable exe shows while it unpacks.
 * Run with Electron, it uses Chromium to rasterize:  npm run icon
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

/** 24-bit bottom-up BMP from RGBA pixels (NSIS BgImage needs a .bmp). */
function buildBmp(width, height, rgba) {
    const rowSize = Math.ceil((width * 3) / 4) * 4;
    const data = Buffer.alloc(rowSize * height);
    for (let y = 0; y < height; y++) {
        const dst = (height - 1 - y) * rowSize;
        for (let x = 0; x < width; x++) {
            const s = (y * width + x) * 4;
            data[dst + x * 3] = rgba[s + 2];
            data[dst + x * 3 + 1] = rgba[s + 1];
            data[dst + x * 3 + 2] = rgba[s];
        }
    }
    const header = Buffer.alloc(54);
    header.write('BM', 0, 'latin1');
    header.writeUInt32LE(54 + data.length, 2);
    header.writeUInt32LE(54, 10);
    header.writeUInt32LE(40, 14);
    header.writeInt32LE(width, 18);
    header.writeInt32LE(height, 22);
    header.writeUInt16LE(1, 26);
    header.writeUInt16LE(24, 28);
    header.writeUInt32LE(data.length, 34);
    header.writeInt32LE(2835, 38);
    header.writeInt32LE(2835, 42);
    return Buffer.concat([header, data]);
}

const SPLASH_W = 440;
const SPLASH_H = 180;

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

    const pixels = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const W = ${SPLASH_W}, H = ${SPLASH_H};
            const c = document.createElement('canvas');
            c.width = W;
            c.height = H;
            const ctx = c.getContext('2d');
            const bg = ctx.createLinearGradient(0, 0, 0, H);
            bg.addColorStop(0, '#34302c');
            bg.addColorStop(1, '#1f1d1b');
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, W, H);
            ctx.strokeStyle = '#ff8a1e';
            ctx.lineWidth = 2;
            ctx.strokeRect(1, 1, W - 2, H - 2);
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 28, 34, 112, 112);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 34px "Segoe UI", Arial, sans-serif';
            ctx.textBaseline = 'alphabetic';
            ctx.fillText('Fontfurna', 160, 82);
            ctx.fillStyle = '#b9b2aa';
            ctx.font = '15px "Segoe UI", Arial, sans-serif';
            ctx.fillText('Bitmap font generator', 162, 106);
            ctx.fillStyle = '#ffb347';
            ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
            ctx.fillText('Starting, please wait…', 162, 140);
            resolve(Array.from(ctx.getImageData(0, 0, W, H).data));
        };
        img.onerror = () => reject(new Error('svg load failed'));
        img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';
    })`);
    fs.writeFileSync(path.join(root, 'build', 'splash.bmp'), buildBmp(SPLASH_W, SPLASH_H, pixels));
    console.log('wrote build/icon.png, build/icon.ico and build/splash.bmp');
    app.exit(0);
});
