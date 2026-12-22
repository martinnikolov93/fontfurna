'use strict';

/**
 * Updater for the portable exe, from the GitHub releases of the repo.
 *
 * electron-updater does not support the portable target, so this does it by hand:
 * 1. check: github.com/<repo>/releases/latest redirects to .../releases/tag/v<version>
 *    (no API call, so no API rate limit),
 * 2. download: .../releases/download/v<version>/Fontfurna-<version>-portable.exe next to
 *    the running exe (as .download),
 * 3. install: a hidden PowerShell waits for the portable launcher to exit, moves the new
 *    exe in place (deleting the old one), and starts it.
 *
 * A release only needs the portable exe as an asset, named like package.json's
 * build.portable.artifactName. Run from source (npm start) it only reports new versions.
 */

const { app, net, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPO = 'martinnikolov93/fontfurna';
// For testing against a local server: FONTFURNA_UPDATE_BASE=http://127.0.0.1:8123
const BASE = (process.env.FONTFURNA_UPDATE_BASE || `https://github.com/${REPO}`).replace(/\/+$/, '');

const assetName = (version) => `Fontfurna-${version}-portable.exe`;

function parseVersion(v) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v).trim());
    return m ? m.slice(1, 4).map(Number) : null;
}

function isNewer(remote, local) {
    const a = parseVersion(remote);
    const b = parseVersion(local);
    if (!a || !b) {
        return false;
    }
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] > b[i];
        }
    }
    return false;
}

/** The exe the user started (set by the electron-builder portable launcher). */
const portableExe = () => process.env.PORTABLE_EXECUTABLE_FILE || null;

let latest = null;
let busy = false;

/** Where url redirects to (Location of the first redirect), or null. net.fetch does not expose it. */
function redirectTarget(url) {
    return new Promise((resolve, reject) => {
        const req = net.request({ url, method: 'HEAD', redirect: 'manual', cache: 'no-store' });
        const timer = setTimeout(() => {
            req.abort();
            reject(new Error('Update check timed out'));
        }, 15000);
        const finish = (value) => {
            clearTimeout(timer);
            resolve(value);
        };
        req.on('redirect', (status, method, redirectUrl) => {
            req.abort();
            finish(new URL(redirectUrl, url).href);
        });
        req.on('response', (res) => {
            res.on('data', () => {});
            finish(null);
        });
        req.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
        req.end();
    });
}

/** { current, latest, available, canInstall, page } */
async function check() {
    const current = app.getVersion();
    const target = await redirectTarget(`${BASE}/releases/latest`);
    // With no release yet GitHub answers 404 (or redirects back to /releases).
    const m = target && /\/releases\/tag\/([^/?#]+)/.exec(target);
    if (!m) {
        return { current, latest: null, available: false, canInstall: false, page: `${BASE}/releases` };
    }
    const tag = decodeURIComponent(m[1]);
    const version = tag.replace(/^v/, '');
    latest = { tag, version, page: target, url: `${BASE}/releases/download/${encodeURIComponent(tag)}/${assetName(version)}` };
    return {
        current,
        latest: version,
        available: isNewer(version, current),
        canInstall: !!portableExe(),
        page: latest.page,
    };
}

async function download(url, file, onProgress) {
    const res = await net.fetch(url, { cache: 'no-store' });
    if (!res.ok) {
        throw new Error(`Download failed: HTTP ${res.status} for ${url}`);
    }
    const total = Number(res.headers.get('content-length')) || 0;
    const out = fs.createWriteStream(file);
    const done = new Promise((resolve, reject) => {
        out.on('finish', resolve);
        out.on('error', reject);
    });
    let received = 0;
    let lastPercent = -1;
    try {
        const reader = res.body.getReader();
        for (;;) {
            const { done: end, value } = await reader.read();
            if (end) {
                break;
            }
            received += value.length;
            if (!out.write(Buffer.from(value))) {
                await new Promise((r) => out.once('drain', r));
            }
            const percent = total ? Math.floor((received / total) * 100) : -1;
            if (percent !== lastPercent) {
                lastPercent = percent;
                onProgress({ received, total, percent });
            }
        }
    } finally {
        out.end();
        await done;
    }
    if (total && received !== total) {
        throw new Error(`Download incomplete: ${received} of ${total} bytes`);
    }
    // A portable exe starts with "MZ"; anything else is an error page or a broken file.
    const head = Buffer.alloc(2);
    const fd = fs.openSync(file, 'r');
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    if (head.toString('latin1') !== 'MZ' || received < 1024 * 1024) {
        throw new Error('The downloaded file is not a valid exe.');
    }
}

const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * Starts the hidden PowerShell that waits for this app and the portable launcher
 * (process.ppid, which then deletes its temp folder) to exit, moves the new exe in place
 * and starts it. Log: %TEMP%\fontfurna-update.log
 *
 * Two steps on purpose: libuv puts child processes in a kill-on-close job, so a plain child
 * dies with the app, and PowerShell does not run at all when started detached (no console).
 * The first, short-lived PowerShell starts the second one, which is outside the job.
 */
function startSwap({ oldExe, tmp, target, dir }) {
    const log = path.join(app.getPath('temp'), 'fontfurna-update.log');
    const script = [
        `$ErrorActionPreference = 'SilentlyContinue'`,
        `$log = ${psQuote(log)}`,
        `function Log($m) { "$(Get-Date -Format s) $m" | Out-File -FilePath $log -Append -Encoding utf8 }`,
        `Log 'waiting for Fontfurna to exit'`,
        `Wait-Process -Id ${process.pid} -Timeout 60`,
        `Wait-Process -Id ${process.ppid} -Timeout 60`,
        `$ok = $false`,
        `for ($i = 0; $i -lt 30 -and -not $ok; $i++) {`,
        `    try { Move-Item -LiteralPath ${psQuote(tmp)} -Destination ${psQuote(target)} -Force -ErrorAction Stop; $ok = $true } catch { Log "move failed: $_"; Start-Sleep -Milliseconds 500 }`,
        `}`,
        `if ($ok -and ${psQuote(oldExe)} -ne ${psQuote(target)}) { Remove-Item -LiteralPath ${psQuote(oldExe)} -Force }`,
        `if ($ok) { Log ${psQuote('updated to ' + target)}; Start-Process -FilePath ${psQuote(target)} } else { Log 'update failed, starting the old version'; Start-Process -FilePath ${psQuote(oldExe)} }`,
    ].join('\n');
    const b64 = Buffer.from(script, 'utf16le').toString('base64');
    const launch = `Start-Process -FilePath powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${b64}'`;
    return new Promise((resolve, reject) => {
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', launch], {
            stdio: 'ignore',
            windowsHide: true,
            cwd: dir,
        });
        child.on('error', reject);
        child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Could not start the update (PowerShell exit code ${code}).`))));
    });
}

/**
 * Downloads the latest release next to the running portable exe, then quits so the
 * launcher exits and a hidden PowerShell swaps the files and starts the new version.
 */
async function install(onProgress) {
    if (busy) {
        throw new Error('The update is already downloading.');
    }
    const oldExe = portableExe();
    if (!oldExe) {
        throw new Error('Updates can only be installed in the portable exe.');
    }
    busy = true;
    try {
        if (!latest) {
            await check();
        }
        if (!latest || !isNewer(latest.version, app.getVersion())) {
            throw new Error('No newer version found.');
        }
        const dir = path.dirname(oldExe);
        // A versioned name (Fontfurna-1.2.0-portable.exe) gets the new version name, a renamed exe keeps its name.
        const target = /^Fontfurna-\d+\.\d+\.\d+.*-portable\.exe$/i.test(path.basename(oldExe))
            ? path.join(dir, assetName(latest.version))
            : oldExe;
        const tmp = target + '.download';
        try {
            await download(latest.url, tmp, onProgress);
        } catch (err) {
            fs.rmSync(tmp, { force: true });
            if (err.code === 'EPERM' || err.code === 'EACCES') {
                throw new Error(`No write access to ${dir}. Download the new version from the releases page.`);
            }
            throw err;
        }

        try {
            await startSwap({ oldExe, tmp, target, dir });
        } catch (err) {
            fs.rmSync(tmp, { force: true });
            throw err;
        }
        setTimeout(() => app.quit(), 200);
        return { version: latest.version, file: target };
    } finally {
        busy = false;
    }
}

const openReleasePage = () => shell.openExternal(latest ? latest.page : `${BASE}/releases`);

module.exports = { check, install, openReleasePage, isNewer, parseVersion };
