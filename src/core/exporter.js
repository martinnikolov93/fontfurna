'use strict';

const fs = require('fs');
const path = require('path');
const { encodePng } = require('./image');
const { normalize } = require('./settings');
const { generateFont, generateHalf } = require('./generator');

/**
 * Template variables (same names as ShoeBox):
 *   outer: @fileName @fileShortName @advanceY @texW @texH @count @padding @kerning
 *          @loop @kernPairCount @kernLoop
 *   loop:  @id @x @y @w @h @sx @sy @advanceX @advanceY @letter
 *   kerning loop: @kernPairIdA @kernPairIdB @kernPairAmount
 * Escape sequences \t \n \r in templates become real characters.
 */

function unescapeTemplate(t) {
    return String(t).replace(/\\([tnr\\])/g, (m, c) => ({ t: '\t', n: '\n', r: '\r', '\\': '\\' }[c]));
}

/** Replaces @vars, longest names first so @fileName does not eat @fileNameX. */
function fill(template, vars) {
    const names = Object.keys(vars).sort((a, b) => b.length - a.length);
    const re = new RegExp('@(' + names.join('|') + ')', 'g');
    return template.replace(re, (m, name) => String(vars[name]));
}

function withNewline(line) {
    return line.endsWith('\n') ? line : line + '\n';
}

/**
 * Output paths for a source PNG. fileName is a template, "@fileOriginalName" is the
 * source name without extension; the extension of fileName picks the data file type.
 */
function resolveOutput(sourcePath, settings, suffix = '') {
    const s = normalize(settings);
    const dir = path.dirname(sourcePath);
    const original = path.basename(sourcePath, path.extname(sourcePath));
    const name = s.fileName.replace(/@fileOriginalName/g, original) || original + '-export.xml';
    const ext = path.extname(name) || '.xml';
    const base = path.basename(name, ext) + suffix;
    return {
        dir,
        base,
        dataPath: path.join(dir, base + ext),
        pngPath: path.join(dir, base + '.png'),
        /** Full path without extension, what ShoeBox writes as @fileName. */
        fileNameNoExt: path.join(dir, base),
    };
}

function buildFontFile(result, out) {
    const s = result.settings;
    const loopT = unescapeTemplate(s.fileFormatLoop);
    const kernT = unescapeTemplate(s.fileFormatLoopKerning);
    const outerT = unescapeTemplate(s.fileFormatOuter);

    const loop = result.chars.map((c) => withNewline(fill(loopT, {
        id: c.id,
        x: c.x,
        y: c.y,
        w: c.w,
        h: c.h,
        sx: c.xoffset,
        sy: c.yoffset,
        advanceX: c.xadvance,
        advanceY: result.lineHeight,
        letter: c.char,
    }))).join('');

    const kernLoop = result.kernings.map((k) => withNewline(fill(kernT, {
        kernPairIdA: k.first,
        kernPairIdB: k.second,
        kernPairAmount: k.amount,
    }))).join('');

    return fill(outerT, {
        fileName: out.fileNameNoExt,
        fileShortName: out.base,
        advanceY: result.lineHeight,
        texW: result.texW,
        texH: result.texH,
        count: result.chars.length,
        padding: s.texPadding,
        kerning: s.kerningValue,
        loop,
        kernPairCount: result.kernings.length,
        kernLoop,
    });
}

/**
 * Generates and writes the font next to the source (or into outDir).
 * Returns the list of written files.
 */
function exportFont(source, sourcePath, settings, opts = {}) {
    const s = normalize(settings);
    const full = opts.result || generateFont(source, s);
    // File Generate 2x: the PNG is the @2x design. Writes the half size font under the
    // normal name and the 100% font with a "@2x" suffix (Apple style).
    const jobs = s.fileGenerate2x
        ? [{ result: generateHalf(source, s), suffix: '' }, { result: full, suffix: '@2x' }]
        : [{ result: full, suffix: '' }];
    const written = [];
    for (const job of jobs) {
        const out = resolveOutput(opts.outPath || sourcePath, s, job.suffix);
        if (opts.outPath) {
            // Save As: the chosen file name wins over the template.
            const ext = path.extname(opts.outPath) || path.extname(out.dataPath);
            out.base = path.basename(opts.outPath, path.extname(opts.outPath)) + job.suffix;
            out.dataPath = path.join(out.dir, out.base + ext);
            out.pngPath = path.join(out.dir, out.base + '.png');
            out.fileNameNoExt = path.join(out.dir, out.base);
        }
        fs.writeFileSync(out.pngPath, encodePng(job.result.atlas));
        fs.writeFileSync(out.dataPath, buildFontFile(job.result, out), 'utf8');
        written.push(out.pngPath, out.dataPath);
    }
    return written;
}

module.exports = { unescapeTemplate, fill, resolveOutput, buildFontFile, exportFont };
