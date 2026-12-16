'use strict';

const { createImage, blitExtruded, downscale2x } = require('./image');
const { sliceGlyphs } = require('./slicer');
const { packTight } = require('./packer');
const { normalize } = require('./settings');

/**
 * Builds the font: slices the source, maps the slices to the characters of
 * txtChars (in reading order), packs them into an atlas and computes metrics.
 *
 * yoffset = glyphTop - baseline + lineHeight, so glyph bottoms on the baseline
 * land exactly on lineHeight in a BitmapText line (matches ShoeBox output).
 */
function generateFont(source, rawSettings) {
    const s = normalize(rawSettings);
    const lineHeight = s.txtLineHeight;
    const pad = Math.max(0, s.texPadding);
    const extrude = Math.max(0, s.texExtrudeSize);
    const chars = Array.from(s.txtChars_UTF8);
    const warnings = [];

    const { bands, glyphs: slices } = sliceGlyphs(source, { mergeBlobSize: s.mergeBlobSize });

    const usedCount = Math.min(chars.length, slices.length);
    if (slices.length < chars.length) {
        warnings.push(`Only ${slices.length} glyphs found in the image for ${chars.length} chars: "${chars.slice(slices.length).join('')}" have no image.`);
    } else if (slices.length > chars.length) {
        warnings.push(`${slices.length - chars.length} glyph(s) in the image have no char in Txt Chars and are left out.`);
    }

    const glyphs = [];
    for (let i = 0; i < usedCount; i++) {
        const sl = slices[i];
        glyphs.push({
            char: chars[i],
            id: chars[i].codePointAt(0),
            src: sl,
            w: sl.w,
            h: sl.h,
            xoffset: 0,
            yoffset: sl.y - sl.baseline + lineHeight,
            xadvance: sl.w,
            x: 0,
            y: 0,
        });
    }

    const seen = new Set();
    for (const g of glyphs) {
        if (seen.has(g.id)) {
            warnings.push(`Char "${g.char}" appears more than once in Txt Chars.`);
        }
        seen.add(g.id);
    }

    // Monospace: the chosen chars (all when Mono Chars is empty) get one cell width, centered.
    let monoWidth = 0;
    let monoAutoWidth = 0;
    if (s.txtMonospace && glyphs.length) {
        const monoSet = new Set(Array.from(s.txtMonoChars_UTF8 || '').filter((c) => !/\s/.test(c)));
        const mono = monoSet.size ? glyphs.filter((g) => monoSet.has(g.char)) : glyphs;
        const missing = [...monoSet].filter((c) => !glyphs.some((g) => g.char === c));
        if (missing.length) {
            warnings.push(`Mono Chars "${missing.join('')}" are not in Txt Chars.`);
        }
        if (mono.length) {
            monoAutoWidth = Math.max(...mono.map((g) => g.w));
            monoWidth = s.txtMonoWidth > 0 ? s.txtMonoWidth : monoAutoWidth;
            for (const g of mono) {
                g.xoffset = Math.floor((monoWidth - g.w) / 2);
                g.xadvance = monoWidth;
                g.mono = true;
            }
            const wider = mono.filter((g) => g.w > monoWidth).map((g) => g.char);
            if (wider.length) {
                warnings.push(`Mono Width ${monoWidth} is narrower than "${wider.join('')}" (widest ${monoAutoWidth}).`);
            }
        }
    }

    // Kerning Value: extra space in pixels between every character.
    if (s.kerningValue) {
        for (const g of glyphs) {
            g.xadvance += s.kerningValue;
        }
    }

    const cell = extrude * 2 + pad;
    const packed = packTight(glyphs.map((g) => ({ w: g.w + cell, h: g.h + cell })), {
        maxSize: s.texMaxSize,
        powerOfTwo: s.texPowerOfTwo,
    });
    const atlas = createImage(packed.width, packed.height);
    glyphs.forEach((g, i) => {
        const r = packed.rects[i];
        g.x = r.x + extrude;
        g.y = r.y + extrude;
        blitExtruded(source, g.src.x, g.src.y, g.w, g.h, atlas, g.x, g.y, extrude);
    });

    // Whitespace chars without an image, unless Txt Chars already maps them.
    const spaces = [];
    if (!seen.has(32)) {
        spaces.push({ char: ' ', id: 32, x: 0, y: 0, w: 0, h: 0, xoffset: 0, yoffset: 0, xadvance: s.txtSpaceWidth });
    }
    if (!seen.has(9)) {
        spaces.push({ char: '\t', id: 9, x: 0, y: 0, w: 0, h: 0, xoffset: 0, yoffset: 0, xadvance: s.txtSpaceWidth * s.txtTabSizeSpaces });
    }

    const kernings = s.kerningBuildPairs ? buildKerningPairs(source, glyphs, s.kerningPairs_UTF8, s.kerningRays) : [];
    if (s.kerningBuildPairs && s.kerningRays <= 0) {
        warnings.push('Kerning Build Pairs is on but Kerning Rays is 0, no pairs are built (6-8 is a good value).');
    }

    return {
        settings: s,
        monoWidth,
        monoAutoWidth,
        source,
        bands,
        slices,
        glyphs,
        spaces,
        chars: [...glyphs, ...spaces],
        kernings,
        atlas,
        texW: packed.width,
        texH: packed.height,
        lineHeight,
        warnings,
    };
}

/**
 * Optical kerning, as ShoeBox describes it: rays are shot at the glyphs and the empty
 * "volume" right of the first and left of the second glyph is measured. Each pair is
 * moved so its average gap matches the typical gap of the font (the median over all
 * glyph pairs). Pairs that come out at 0 are left out.
 */
function buildKerningPairs(img, glyphs, pairsText, rays) {
    if (!rays || rays <= 0 || glyphs.length < 2) {
        return [];
    }
    // Per glyph: empty pixels on the left / right of every row, in line coordinates (yoffset based).
    const profiles = new Map();
    for (const g of glyphs) {
        const left = new Int32Array(g.h).fill(-1);
        const right = new Int32Array(g.h).fill(-1);
        for (let y = 0; y < g.h; y++) {
            const row = (g.src.y + y) * img.width + g.src.x;
            for (let x = 0; x < g.w; x++) {
                if (img.data[(row + x) * 4 + 3] > 0) {
                    left[y] = x;
                    break;
                }
            }
            for (let x = g.w - 1; x >= 0; x--) {
                if (img.data[(row + x) * 4 + 3] > 0) {
                    right[y] = g.w - 1 - x;
                    break;
                }
            }
        }
        profiles.set(g, { left, right });
    }

    const averageGap = (a, b) => {
        const from = Math.max(a.yoffset, b.yoffset);
        const to = Math.min(a.yoffset + a.h, b.yoffset + b.h);
        if (to <= from) {
            return null;
        }
        const pa = profiles.get(a);
        const pb = profiles.get(b);
        let sum = 0;
        let hits = 0;
        for (let r = 0; r < rays; r++) {
            const ly = Math.floor(from + (to - from) * (r + 0.5) / rays);
            const ra = pa.right[ly - a.yoffset];
            const lb = pb.left[ly - b.yoffset];
            if (ra >= 0 && lb >= 0) {
                sum += ra + (a.xadvance - a.xoffset - a.w) + b.xoffset + lb;
                hits++;
            }
        }
        return hits ? sum / hits : null;
    };

    const all = [];
    for (const a of glyphs) {
        for (const b of glyphs) {
            const gap = averageGap(a, b);
            if (gap !== null) {
                all.push(gap);
            }
        }
    }
    if (!all.length) {
        return [];
    }
    all.sort((x, y) => x - y);
    const reference = all[Math.floor(all.length / 2)];

    const byChar = new Map(glyphs.map((g) => [g.char, g]));
    const done = new Set();
    const out = [];
    for (const pair of String(pairsText).split(/\s+/)) {
        const cp = Array.from(pair);
        if (cp.length !== 2 || !byChar.has(cp[0]) || !byChar.has(cp[1]) || done.has(pair)) {
            continue;
        }
        done.add(pair);
        const gap = averageGap(byChar.get(cp[0]), byChar.get(cp[1]));
        const amount = gap === null ? 0 : Math.round(reference - gap);
        if (amount !== 0) {
            out.push({ first: cp[0].codePointAt(0), second: cp[1].codePointAt(0), amount });
        }
    }
    return out;
}

/** "File Generate 2x": the PNG is the @2x design, this makes the half size (1x) font. */
function generateHalf(source, rawSettings) {
    const s = normalize(rawSettings);
    return generateFont(downscale2x(source), {
        ...s,
        txtLineHeight: Math.round(s.txtLineHeight / 2),
        txtSpaceWidth: Math.round(s.txtSpaceWidth / 2),
        kerningValue: Math.round(s.kerningValue / 2),
        txtMonoWidth: Math.round(s.txtMonoWidth / 2),
        texExtrudeSize: s.texExtrudeSize,
    });
}

/**
 * Auto fit (ShoeBox: "130% versal height"): line height = 130% of the capital height
 * (median glyph height above the baseline), space width = half the median glyph width.
 */
function autoFitSettings(source, rawSettings) {
    const s = normalize(rawSettings);
    const { glyphs } = sliceGlyphs(source, { mergeBlobSize: s.mergeBlobSize });
    if (!glyphs.length) {
        return s;
    }
    const heights = glyphs.map((g) => g.baseline - g.y).sort((a, b) => a - b);
    const widths = glyphs.map((g) => g.w).sort((a, b) => a - b);
    const median = (arr) => arr[Math.floor(arr.length / 2)];
    return {
        ...s,
        txtLineHeight: Math.max(1, Math.round(median(heights) * 1.3)),
        txtSpaceWidth: Math.max(1, Math.round(median(widths) / 2)),
    };
}

module.exports = { generateFont, generateHalf, autoFitSettings, buildKerningPairs };
