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
        const src = path.join(tmpOut, exe);
        const dest = path.join(release, exe);
        try {
            fs.copyFileSync(src, dest);
            built = dest;
            console.log('Built ' + dest);
        } catch (err) {
            if (err.code !== 'EBUSY' && err.code !== 'EPERM') {
                throw err;
            }
            // Usually that exe is running. Keep the build in the temp folder instead.
            built = src;
            console.warn(`${dest} is in use (is it running?), the new exe stays at ${src}`);
        }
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
