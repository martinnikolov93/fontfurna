#!/usr/bin/env node
'use strict';

/**
 * Builds the portable Windows exe.
 * electron-builder works in a temp folder outside the project, because VS Code
 * (an Electron app) locks .asar files inside an open workspace and the build fails
 * with EBUSY. Only the finished exe is copied into ./release.
 *
 * The portable launcher window is patched to stay invisible (see patchPortableLauncher).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const builder = require('electron-builder');

const root = path.resolve(__dirname, '..');
const tmpOut = path.join(os.tmpdir(), 'fontfurna-build');
const release = path.join(root, 'release');
const templatesCopy = path.join(os.tmpdir(), 'fontfurna-nsis-templates');

/**
 * electron-builder's portable launcher shows its (empty) NSIS window "Setup: Installing" for a
 * moment when the exe starts and again when the app closes, because with a splashImage it is
 * not silent (the BgImage splash needs that window). This uses a copy of its NSIS templates in
 * which that window is made fully transparent, moved off screen and kept out of the taskbar
 * before it is ever shown; the splash is a separate window and stays visible.
 * The template is built into electron-builder and cannot be set in the config, hence the copy.
 */
function patchPortableLauncher() {
    const nsisUtil = require('app-builder-lib/out/targets/nsis/nsisUtil');
    const original = nsisUtil.nsisTemplatesDir;
    fs.rmSync(templatesCopy, { recursive: true, force: true });
    fs.cpSync(original, templatesCopy, { recursive: true });
    const file = path.join(templatesCopy, 'portable.nsi');
    const nsi = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const anchor = 'Function .onGUIInit\n  InitPluginsDir\n';
    if (nsi.split(anchor).length !== 2) {
        throw new Error('portable.nsi of electron-builder changed, cannot patch it');
    }
    const invisible = [
        '  ; Fontfurna: never show the launcher window, only the splash',
        "  System::Call 'user32::GetWindowLong(p $HWNDPARENT, i -20) i .r0'",
        '  IntOp $0 $0 | 0x00080080 ; WS_EX_LAYERED | WS_EX_TOOLWINDOW',
        "  System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -20, i r0)'",
        "  System::Call 'user32::SetLayeredWindowAttributes(p $HWNDPARENT, i 0, i 0, i 2)' ; alpha 0",
        "  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i -32000, i -32000, i 0, i 0, i 0x14)'",
        '',
    ].join('\n');
    fs.writeFileSync(file, nsi.replace(anchor, anchor + invisible + '\n'));
    nsisUtil.nsisTemplatesDir = templatesCopy;
}

/** Builds the portable exe and returns its path in ./release. */
async function build() {
    fs.rmSync(tmpOut, { recursive: true, force: true });
    patchPortableLauncher();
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
