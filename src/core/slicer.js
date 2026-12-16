'use strict';

/**
 * Splits a source image into glyph blobs, the way ShoeBox does:
 * the image is cut into rows (bands) at fully transparent lines, each band is cut into
 * glyphs at fully transparent columns, and gaps of at most `mergeBlobSize` pixels
 * do not split (so parts of one glyph stay together). Each glyph is then trimmed
 * to its opaque bounding box.
 *
 * Every band gets a baseline: the most common glyph bottom, used for yoffset.
 */

function findRuns(flags, mergeGap) {
    const runs = [];
    let start = -1;
    let lastOn = -1;
    for (let i = 0; i < flags.length; i++) {
        if (!flags[i]) {
            continue;
        }
        if (start < 0) {
            start = i;
        } else if (i - lastOn - 1 > mergeGap) {
            runs.push([start, lastOn + 1]);
            start = i;
        }
        lastOn = i;
    }
    if (start >= 0) {
        runs.push([start, lastOn + 1]);
    }
    return runs;
}

function pickBaseline(bottoms) {
    const counts = new Map();
    for (const b of bottoms) {
        counts.set(b, (counts.get(b) || 0) + 1);
    }
    let best = -1;
    let bestCount = 0;
    for (const [b, c] of counts) {
        if (c > bestCount || (c === bestCount && b > best)) {
            best = b;
            bestCount = c;
        }
    }
    if (bestCount >= 2 || bottoms.length === 1) {
        return best;
    }
    const sorted = [...bottoms].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

/**
 * @param {{width:number,height:number,data:Uint8Array}} img
 * @param {{mergeBlobSize?:number, alphaThreshold?:number}} [opts]
 * @returns {{bands:Array<{top:number,bottom:number,baseline:number}>, glyphs:Array<{x:number,y:number,w:number,h:number,band:number,baseline:number}>}}
 */
function sliceGlyphs(img, opts = {}) {
    const merge = Math.max(0, opts.mergeBlobSize || 0);
    const threshold = opts.alphaThreshold || 0;
    const { width: W, height: H, data } = img;
    const opaque = (x, y) => data[(y * W + x) * 4 + 3] > threshold;

    const rowFlags = new Uint8Array(H);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            if (opaque(x, y)) {
                rowFlags[y] = 1;
                break;
            }
        }
    }

    const bands = [];
    const glyphs = [];
    for (const [top, bottom] of findRuns(rowFlags, merge)) {
        const colFlags = new Uint8Array(W);
        for (let x = 0; x < W; x++) {
            for (let y = top; y < bottom; y++) {
                if (opaque(x, y)) {
                    colFlags[x] = 1;
                    break;
                }
            }
        }
        const bandGlyphs = [];
        for (const [x0, x1] of findRuns(colFlags, merge)) {
            let gy0 = bottom;
            let gy1 = top;
            for (let y = top; y < bottom; y++) {
                for (let x = x0; x < x1; x++) {
                    if (opaque(x, y)) {
                        if (y < gy0) {
                            gy0 = y;
                        }
                        gy1 = y + 1;
                        break;
                    }
                }
            }
            bandGlyphs.push({ x: x0, y: gy0, w: x1 - x0, h: gy1 - gy0, band: bands.length });
        }
        const baseline = pickBaseline(bandGlyphs.map((g) => g.y + g.h));
        for (const g of bandGlyphs) {
            g.baseline = baseline;
            glyphs.push(g);
        }
        bands.push({ top, bottom, baseline });
    }
    return { bands, glyphs };
}

module.exports = { sliceGlyphs, findRuns, pickBaseline };
