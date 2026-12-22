#!/usr/bin/env node
'use strict';

/**
 * Builds the portable Windows exe.
 * electron-builder works in a temp folder outside the project, because VS Code
 * (an Electron app) locks .asar files inside an open workspace and the build fails
 * with EBUSY. Only the finished exe is copied into ./release.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const builder = require('electron-builder');

const root = path.resolve(__dirname, '..');
const tmpOut = path.join(os.tmpdir(), 'fontfurna-build');
const release = path.join(root, 'release');

/** Builds the portable exe and returns its path in ./release. */
async function build() {
    fs.rmSync(tmpOut, { recursive: true, force: true });
    await builder.build({
        projectDir: root,
        win: ['portable'],
        x64: true,
        config: {
            directories: { output: tmpOut },
        },
    });
    fs.mkdirSync(release, { recursive: true });
    const exes = fs.readdirSync(tmpOut).filter((f) => f.toLowerCase().endsWith('.exe'));
    if (!exes.length) {
        throw new Error('No exe produced in ' + tmpOut);
    }
    let built = null;
    for (const exe of exes) {
        built = path.join(release, exe);
        fs.copyFileSync(path.join(tmpOut, exe), built);
        console.log('Built ' + built);
    }
    return built;
}

module.exports = { build };

if (require.main === module) {
    build().catch((err) => {
        console.error(err);
        process.exitCode = 1;
    });
}
