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

async function main() {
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
    for (const exe of exes) {
        fs.copyFileSync(path.join(tmpOut, exe), path.join(release, exe));
        console.log('Built ' + path.join(release, exe));
    }
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
