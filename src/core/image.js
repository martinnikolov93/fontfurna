'use strict';

const fs = require('fs');
const { PNG } = require('pngjs');

/**
 * Raw RGBA image: { width, height, data } where data is a Buffer/Uint8Array
 * of width * height * 4 bytes, straight (non premultiplied) alpha.
 */

function createImage(width, height) {
    return { width, height, data: Buffer.alloc(width * height * 4) };
}

function decodePng(buffer) {
    const png = PNG.sync.read(buffer);
    return { width: png.width, height: png.height, data: png.data };
}

function encodePng(img) {
    const png = new PNG({ width: img.width, height: img.height });
    png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
    return PNG.sync.write(png, { colorType: 6 });
}

function loadPng(filePath) {
    return decodePng(fs.readFileSync(filePath));
}

function savePng(filePath, img) {
    fs.writeFileSync(filePath, encodePng(img));
}

/** Copies a rectangle of src into dst at (dx, dy). */
function blit(src, sx, sy, w, h, dst, dx, dy) {
    for (let row = 0; row < h; row++) {
        const s = ((sy + row) * src.width + sx) * 4;
        const d = ((dy + row) * dst.width + dx) * 4;
        dst.data.set(src.data.subarray(s, s + w * 4), d);
    }
}

/**
 * Copies a rectangle like blit, and repeats its edge pixels `e` times around it.
 * (dx, dy) is where the glyph itself lands, the extrusion goes outside it.
 */
function blitExtruded(src, sx, sy, w, h, dst, dx, dy, e) {
    for (let row = -e; row < h + e; row++) {
        const srow = sy + Math.min(h - 1, Math.max(0, row));
        for (let col = -e; col < w + e; col++) {
            const scol = sx + Math.min(w - 1, Math.max(0, col));
            const s = (srow * src.width + scol) * 4;
            const d = ((dy + row) * dst.width + dx + col) * 4;
            dst.data[d] = src.data[s];
            dst.data[d + 1] = src.data[s + 1];
            dst.data[d + 2] = src.data[s + 2];
            dst.data[d + 3] = src.data[s + 3];
        }
    }
}

/** Half size image, 2x2 box filter with premultiplied alpha (no dark fringes). */
function downscale2x(img) {
    const w = Math.max(1, Math.ceil(img.width / 2));
    const h = Math.max(1, Math.ceil(img.height / 2));
    const out = createImage(w, h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            let r = 0, g = 0, b = 0, a = 0;
            for (let oy = 0; oy < 2; oy++) {
                for (let ox = 0; ox < 2; ox++) {
                    const px = Math.min(img.width - 1, x * 2 + ox);
                    const py = Math.min(img.height - 1, y * 2 + oy);
                    const i = (py * img.width + px) * 4;
                    const pa = img.data[i + 3];
                    r += img.data[i] * pa;
                    g += img.data[i + 1] * pa;
                    b += img.data[i + 2] * pa;
                    a += pa;
                }
            }
            const o = (y * w + x) * 4;
            if (a > 0) {
                out.data[o] = Math.round(r / a);
                out.data[o + 1] = Math.round(g / a);
                out.data[o + 2] = Math.round(b / a);
                out.data[o + 3] = Math.round(a / 4);
            }
        }
    }
    return out;
}

module.exports = {
    createImage,
    decodePng,
    encodePng,
    loadPng,
    savePng,
    blit,
    blitExtruded,
    downscale2x,
};
