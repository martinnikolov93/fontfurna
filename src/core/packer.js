'use strict';

/**
 * MaxRects bin packer (best short side fit). Rectangles are not rotated.
 * `packTight` tries many bin widths and keeps the layout with the smallest area,
 * so the texture comes out as small as possible (like ShoeBox).
 */

class MaxRects {
    constructor(width, height) {
        this.width = width;
        this.height = height;
        this.free = [{ x: 0, y: 0, w: width, h: height }];
    }

    insert(w, h) {
        let best = null;
        let bestShort = Infinity;
        let bestLong = Infinity;
        for (const f of this.free) {
            if (w <= f.w && h <= f.h) {
                const dx = f.w - w;
                const dy = f.h - h;
                const s = Math.min(dx, dy);
                const l = Math.max(dx, dy);
                if (s < bestShort || (s === bestShort && l < bestLong)) {
                    best = { x: f.x, y: f.y, w, h };
                    bestShort = s;
                    bestLong = l;
                }
            }
        }
        if (!best) {
            return null;
        }
        this.place(best);
        return best;
    }

    place(r) {
        const next = [];
        for (const f of this.free) {
            if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) {
                next.push(f);
                continue;
            }
            if (r.x > f.x) {
                next.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
            }
            if (r.x + r.w < f.x + f.w) {
                next.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - (r.x + r.w), h: f.h });
            }
            if (r.y > f.y) {
                next.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
            }
            if (r.y + r.h < f.y + f.h) {
                next.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - (r.y + r.h) });
            }
        }
        this.free = next.filter((a, i) => !next.some((b, j) => i !== j
            && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h
            && (j < i || a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h)));
    }
}

function packInto(sizes, binW, binH) {
    const order = sizes.map((s, i) => i).sort((a, b) => (sizes[b].h - sizes[a].h) || (sizes[b].w - sizes[a].w));
    const bin = new MaxRects(binW, binH);
    const rects = new Array(sizes.length);
    let usedW = 0;
    let usedH = 0;
    for (const i of order) {
        const r = bin.insert(sizes[i].w, sizes[i].h);
        if (!r) {
            return null;
        }
        rects[i] = r;
        usedW = Math.max(usedW, r.x + r.w);
        usedH = Math.max(usedH, r.y + r.h);
    }
    return { rects, width: usedW, height: usedH };
}

function nextPow2(n) {
    let p = 1;
    while (p < n) {
        p *= 2;
    }
    return p;
}

/**
 * @param {Array<{w:number,h:number}>} sizes
 * @param {{maxSize:number, powerOfTwo:boolean}} opts
 * @returns {{rects:Array<{x:number,y:number,w:number,h:number}>, width:number, height:number}}
 */
function packTight(sizes, opts) {
    const maxSize = opts.maxSize;
    if (sizes.length === 0) {
        return { rects: [], width: 1, height: 1 };
    }
    const maxW = Math.max(...sizes.map((s) => s.w));
    const maxH = Math.max(...sizes.map((s) => s.h));
    if (maxW > maxSize || maxH > maxSize) {
        throw new Error(`A glyph (${maxW}x${maxH}) is larger than Tex Max Size ${maxSize}`);
    }
    const area = sizes.reduce((a, s) => a + s.w * s.h, 0);
    const startW = Math.max(maxW, Math.floor(Math.sqrt(area) * 0.7));
    const step = Math.max(1, Math.round((maxSize - startW) / 400));

    let best = null;
    let bestScore = Infinity;
    for (let w = startW; w <= maxSize; w += step) {
        const res = packInto(sizes, w, maxSize);
        if (!res) {
            continue;
        }
        let tw = res.width;
        let th = res.height;
        if (opts.powerOfTwo) {
            tw = nextPow2(tw);
            th = nextPow2(th);
        }
        // Smallest area first, then the most square layout.
        const score = tw * th + Math.abs(tw - th) * 0.01;
        if (score < bestScore) {
            bestScore = score;
            best = { rects: res.rects, width: tw, height: th };
        }
        if (res.height <= maxH) {
            break; // single row, wider bins cannot get smaller
        }
    }
    if (!best) {
        throw new Error(`Glyphs do not fit into ${maxSize}x${maxSize} (Tex Max Size)`);
    }
    return best;
}

module.exports = { MaxRects, packTight, nextPow2 };
