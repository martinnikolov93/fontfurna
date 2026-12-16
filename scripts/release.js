#!/usr/bin/env node
'use strict';

/**
 * Publishes a GitHub release that the in-app updater picks up.
 *
 *   npm run release                      # notes = commit subjects since the last release tag
 *   npm run release -- --notes "Fixes"   # own release notes
 *
 * Steps: checks that the work is committed and pushed, builds the portable exe, creates the
 * release v<package.json version> on the pushed commit and uploads Fontfurna-<version>-portable.exe.
 * Bump "version" in package.json (and commit + push) before each release.
 *
 * Token: GH_TOKEN / GITHUB_TOKEN, otherwise the GitHub login git already uses (git credential).
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { build } = require('./build');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const REPO = 'martinnikolov93/fontfurna';
const API = 'https://api.github.com';

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

function token() {
    if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) {
        return process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
    }
    const out = execFileSync('git', ['credential', 'fill'], {
        cwd: root,
        input: 'protocol=https\nhost=github.com\n\n',
        encoding: 'utf8',
    });
    const m = /^password=(.+)$/m.exec(out);
    if (!m) {
        throw new Error('No GitHub token: set GH_TOKEN or log in to GitHub with git.');
    }
    return m[1].trim();
}

async function gh(method, url, auth, body, headers = {}) {
    const res = await fetch(url.startsWith('http') ? url : API + url, {
        method,
        headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${auth}`,
            'User-Agent': 'fontfurna-release',
            'X-GitHub-Api-Version': '2022-11-28',
            ...(body && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
            ...headers,
        },
        body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body, null, 4)) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { status: res.status, data };
}

function argValue(name) {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : null;
}

async function main() {
    const version = pkg.version;
    const tag = `v${version}`;

    if (git('status', '--porcelain')) {
        throw new Error('Commit your changes first (git status is not clean).');
    }
    git('fetch', '--tags', 'origin');
    const head = git('rev-parse', 'HEAD');
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
    if (git('rev-parse', `origin/${branch}`) !== head) {
        throw new Error(`Push ${branch} first: the release is made from the commit on GitHub.`);
    }

    const auth = token();
    const existing = await gh('GET', `/repos/${REPO}/releases/tags/${tag}`, auth);
    if (existing.status === 200) {
        throw new Error(`Release ${tag} already exists. Bump "version" in package.json first.`);
    }

    let notes = argValue('--notes');
    if (!notes) {
        const tags = git('tag', '--list', 'v*', '--sort=-v:refname').split('\n').filter(Boolean);
        const range = tags.length ? `${tags[0]}..HEAD` : 'HEAD';
        notes = git('log', range, '--no-merges', '--format=- %s');
    }

    const exe = await build();
    const assetName = path.basename(exe);
    const expected = pkg.build.portable.artifactName.replace('${version}', version);
    if (assetName !== expected) {
        throw new Error(`Built ${assetName}, but the updater downloads ${expected}.`);
    }

    console.log(`Creating release ${tag}…`);
    const created = await gh('POST', `/repos/${REPO}/releases`, auth, {
        tag_name: tag,
        target_commitish: head,
        name: `Fontfurna ${version}`,
        body: notes,
        draft: false,
        prerelease: false,
    });
    if (created.status !== 201) {
        throw new Error(`Creating the release failed (${created.status}): ${JSON.stringify(created.data)}`);
    }

    console.log(`Uploading ${assetName} (${(fs.statSync(exe).size / 1048576).toFixed(1)} MB)…`);
    const uploadUrl = created.data.upload_url.replace(/\{.*\}$/, '') + `?name=${encodeURIComponent(assetName)}`;
    const uploaded = await gh('POST', uploadUrl, auth, fs.readFileSync(exe), { 'Content-Type': 'application/octet-stream' });
    if (uploaded.status !== 201) {
        throw new Error(`Uploading the exe failed (${uploaded.status}): ${JSON.stringify(uploaded.data)}`);
    }
    git('fetch', '--tags', 'origin');
    console.log(`Released ${created.data.html_url}`);
}

main().catch((err) => {
    console.error(err.message || err);
    process.exitCode = 1;
});
