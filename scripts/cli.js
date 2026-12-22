#!/usr/bin/env node
'use strict';

/**
 * Command line export, no window:
 *   node scripts/cli.js <image.png> [--settings <settings file>] [--out path/name.xml] [--set key=value ...]
 */

const fs = require('fs');
const path = require('path');
const { loadPng } = require('../src/core/image');
const { parseSettings, normalize } = require('../src/core/settings');
const { generateFont } = require('../src/core/generator');
const { exportFont } = require('../src/core/exporter');

function main(argv) {
    const args = { sets: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--settings') {
            args.settings = argv[++i];
        } else if (a === '--out') {
            args.out = argv[++i];
        } else if (a === '--set') {
            args.sets.push(argv[++i]);
        } else if (a === '-h' || a === '--help') {
            args.help = true;
        } else {
            args.png = a;
        }
    }
    if (args.help || !args.png) {
        console.log('Usage: node scripts/cli.js <image.png> [--settings <settings file>] [--out name.xml] [--set key=value ...]');
        return args.help ? 0 : 1;
    }

    let settings = args.settings ? parseSettings(fs.readFileSync(args.settings, 'utf8')) : normalize({});
    for (const kv of args.sets) {
        const eq = kv.indexOf('=');
        settings[kv.slice(0, eq)] = kv.slice(eq + 1);
    }
    settings = normalize(settings);

    const pngPath = path.resolve(args.png);
    const source = loadPng(pngPath);
    const result = generateFont(source, settings);
    for (const w of result.warnings) {
        console.warn('warning: ' + w);
    }
    const files = exportFont(source, pngPath, settings, {
        result,
        outPath: args.out ? path.resolve(args.out) : undefined,
    });
    console.log(`${result.texW}x${result.texH}, ${result.chars.length} chars`);
    files.forEach((f) => console.log('wrote ' + f));
    return 0;
}

try {
    process.exitCode = main(process.argv.slice(2));
} catch (err) {
    console.error('error: ' + err.message);
    process.exitCode = 1;
}
