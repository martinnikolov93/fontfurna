'use strict';

/* Renderer: UI + PixiJS 6.5.9 views. Runs with nodeIntegration, so it uses the core modules directly. */

const fs = require('fs');
const path = require('path');
const { ipcRenderer, webUtils } = require('electron');

/** The clipboard module is main process only in current Electron. */
const copyText = (text) => ipcRenderer.invoke('clipboard:write', text);
const PIXI = require('pixi.js');
// The page CSP forbids eval, which Pixi 6 uses for uniform sync by default.
require('@pixi/unsafe-eval').install(PIXI);
const { loadPng } = require('./core/image');
const { DEFAULTS, TEMPLATES, normalize, parseSettings, serializeSettings, detectTemplate } = require('./core/settings');
const { generateFont, autoFitSettings } = require('./core/generator');
const { exportFont, resolveOutput } = require('./core/exporter');

const $ = (id) => document.getElementById(id);
const PREVIEW_FONT = 'fontfurna-preview';

const state = {
    settings: loadStoredSettings(),
    sourcePath: null,
    source: null,
    result: null,
    error: null,
    settingsPath: null,
    watching: null,
};

// ---------------------------------------------------------------- settings storage

function loadStoredSettings() {
    try {
        return normalize(JSON.parse(localStorage.getItem('settings') || '{}'));
    } catch (e) {
        return normalize({});
    }
}

function storeSettings() {
    localStorage.setItem('settings', JSON.stringify(state.settings, null, 4));
}

// ---------------------------------------------------------------- pixi setup

PIXI.settings.ROUND_PIXELS = false;

function createApp(hostId, background) {
    const host = $(hostId);
    const app = new PIXI.Application({
        backgroundColor: background,
        resizeTo: host,
        antialias: true,
        resolution: window.devicePixelRatio || 1,
        autoDensity: true,
        autoStart: false, // static views: rendered on demand
    });
    app.ticker.stop();
    host.appendChild(app.view);
    const root = new PIXI.Container();
    app.stage.addChild(root);
    new ResizeObserver(() => {
        app.resize();
        app.render();
        host.dispatchEvent(new Event('pixiresize'));
    }).observe(host);
    return { app, host, root };
}

const strip = createApp('stripPanel', 0x5f5f5f);
const atlasView = createApp('atlasPanel', 0x1b1b1b);
const preview = createApp('previewPanel', 0x5a5a5a);

strip.host.addEventListener('pixiresize', drawStrip);
atlasView.host.addEventListener('pixiresize', () => {
    if (!atlasView.userZoomed) {
        fitAtlas();
    }
});
preview.host.addEventListener('pixiresize', layoutPreview);

function imageToTexture(img) {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.byteLength).slice(), img.width, img.height), 0, 0);
    return new PIXI.Texture(new PIXI.BaseTexture(canvas, { scaleMode: PIXI.SCALE_MODES.LINEAR }));
}

let checkerTexture = null;
function getChecker() {
    if (!checkerTexture) {
        const c = document.createElement('canvas');
        c.width = c.height = 16;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 16, 16);
        ctx.fillStyle = '#d6d6d6';
        ctx.fillRect(0, 0, 8, 8);
        ctx.fillRect(8, 8, 8, 8);
        checkerTexture = PIXI.Texture.from(c);
    }
    return checkerTexture;
}

function clearContainer(c) {
    for (const child of c.removeChildren()) {
        child.destroy({ children: true, texture: false });
    }
}

const DPR = window.devicePixelRatio || 1;
/** Snaps a CSS pixel value to a whole device pixel, so text and fills are not resampled. */
const snap = (v) => Math.round(v * DPR) / DPR;
/** Center of a device pixel, for sharp 1px lines. */
const crisp = (v) => (Math.floor(v * DPR) + 0.5) / DPR;

function crispText(text, style) {
    const t = new PIXI.Text(text, {
        fontFamily: 'Segoe UI, Arial, sans-serif',
        fontWeight: 'bold',
        ...style,
    });
    // Rasterize at the screen density; never scaled afterwards.
    t.resolution = DPR;
    t.roundPixels = true;
    return t;
}

/** Small char badge (white on black). Its size is in screen pixels, it must not be put in a scaled container. */
function label(text, x, y, opts = {}) {
    const box = new PIXI.Container();
    const t = crispText(text === ' ' ? '␣' : text === '\t' ? '⇥' : text, {
        fontSize: opts.size || 12,
        fill: opts.color || 0xffffff,
    });
    const w = Math.ceil(t.width) + 6;
    const h = Math.ceil(t.height);
    const bg = new PIXI.Graphics();
    bg.beginFill(opts.bg ?? 0x000000, 0.85).drawRoundedRect(0, 0, w, h, 2).endFill();
    t.position.set(3, 0);
    box.addChild(bg, t);
    box.badgeW = w;
    box.badgeH = h;
    box.position.set(snap(x), snap(y));
    return box;
}

// ---------------------------------------------------------------- strip view (source with slices)

let stripTexture = null;

function drawStrip() {
    clearContainer(strip.root);
    const { source, result } = state;
    if (!source) {
        strip.app.render();
        return;
    }
    const w = strip.host.clientWidth;
    const h = strip.host.clientHeight;
    const scale = Math.min((w - 8) / source.width, (h - 8) / source.height);
    const ox = (w - source.width * scale) / 2;
    const oy = (h - source.height * scale) / 2;

    const sprite = new PIXI.Sprite(stripTexture);
    sprite.scale.set(scale);
    sprite.position.set(ox, oy);
    strip.root.addChild(sprite);

    if (result) {
        const g = new PIXI.Graphics();
        const chars = result.glyphs;
        result.bands.forEach((band) => {
            g.lineStyle(1, 0xd6d64a, 0.9);
            const by = crisp(oy + band.baseline * scale);
            g.moveTo(ox, by).lineTo(ox + source.width * scale, by);
        });
        result.slices.forEach((sl, i) => {
            const band = result.bands[sl.band];
            const mapped = i < chars.length;
            g.lineStyle(1, mapped ? 0xff4040 : 0x909090, mapped ? 0.8 : 0.6);
            const x0 = crisp(ox + sl.x * scale);
            const y0 = crisp(oy + band.top * scale);
            g.drawRect(x0, y0, crisp(ox + (sl.x + sl.w) * scale) - x0, crisp(oy + band.bottom * scale) - y0);
        });
        strip.root.addChild(g);
        result.slices.forEach((sl, i) => {
            const band = result.bands[sl.band];
            const mapped = i < chars.length;
            strip.root.addChild(label(mapped ? chars[i].char : '?', ox + sl.x * scale + 1, oy + band.top * scale + 1, {
                bg: mapped ? 0x000000 : 0x8a2020,
            }));
        });
    }
    strip.app.render();
}

// ---------------------------------------------------------------- atlas view (zoom & pan)

const atlasContent = new PIXI.Container();
const atlasLabels = new PIXI.Container(); // not scaled: badges stay sharp and readable at any zoom
atlasView.root.addChild(atlasContent, atlasLabels);

function placeAtlasLabels() {
    const k = atlasContent.scale.x;
    for (const l of atlasLabels.children) {
        const g = l.glyph;
        const cx = atlasContent.x + (g.x + g.w / 2) * k;
        const cy = atlasContent.y + (g.y + g.h / 2) * k;
        l.position.set(snap(cx - l.badgeW / 2), snap(cy - l.badgeH / 2));
        l.visible = g.w * k > l.badgeW + 2 && g.h * k > l.badgeH + 2;
    }
}

function renderAtlasView() {
    placeAtlasLabels();
    atlasView.app.render();
}
let atlasTexture = null;

function drawAtlas() {
    clearContainer(atlasContent);
    clearContainer(atlasLabels);
    const { result } = state;
    if (!result) {
        atlasView.app.render();
        return;
    }
    const bg = new PIXI.TilingSprite(getChecker(), result.texW, result.texH);
    const sprite = new PIXI.Sprite(atlasTexture);
    const g = new PIXI.Graphics();
    for (const c of result.glyphs) {
        g.lineStyle(1, 0x2a9df4, 0.9);
        g.beginFill(0x2ab7f4, 0.18);
        g.drawRect(c.x, c.y, c.w, c.h);
        g.endFill();
    }
    atlasContent.addChild(bg, g, sprite);
    for (const c of result.glyphs) {
        const l = label(c.char, 0, 0, { size: 12 });
        l.glyph = c;
        atlasLabels.addChild(l);
    }
    const frame = new PIXI.Graphics();
    frame.lineStyle(1, 0x888888, 1).drawRect(0, 0, result.texW, result.texH);
    atlasContent.addChild(frame);
    if (!atlasView.userZoomed) {
        fitAtlas();
    }
    renderAtlasView();
}

function fitAtlas() {
    const { result } = state;
    if (!result) {
        return;
    }
    const w = atlasView.host.clientWidth;
    const h = atlasView.host.clientHeight;
    const scale = Math.min(1, (w - 40) / result.texW, (h - 40) / result.texH);
    atlasContent.scale.set(scale);
    atlasContent.position.set(snap((w - result.texW * scale) / 2), snap((h - result.texH * scale) / 2));
    atlasView.userZoomed = false;
    renderAtlasView();
}

(function setupAtlasInteraction() {
    const el = atlasView.host;
    let drag = null;
    el.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const old = atlasContent.scale.x;
        const next = Math.min(16, Math.max(0.05, old * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
        atlasContent.position.set(mx - (mx - atlasContent.x) * (next / old), my - (my - atlasContent.y) * (next / old));
        atlasContent.scale.set(next);
        atlasView.userZoomed = true;
        renderAtlasView();
    }, { passive: false });
    el.addEventListener('mousedown', (e) => {
        drag = { x: e.clientX - atlasContent.x, y: e.clientY - atlasContent.y };
    });
    window.addEventListener('mousemove', (e) => {
        if (drag) {
            atlasContent.position.set(e.clientX - drag.x, e.clientY - drag.y);
            atlasView.userZoomed = true;
            renderAtlasView();
        }
    });
    window.addEventListener('mouseup', () => {
        drag = null;
    });
    el.addEventListener('dblclick', fitAtlas);
})();

// ---------------------------------------------------------------- preview (pixi BitmapText)

let previewText = null;
let previewBaseline = null;

function installPreviewFont() {
    if (PIXI.BitmapFont.available[PREVIEW_FONT]) {
        PIXI.BitmapFont.uninstall(PREVIEW_FONT);
    }
    const r = state.result;
    const data = new PIXI.BitmapFontData();
    data.info.push({ face: PREVIEW_FONT, size: r.lineHeight });
    data.common.push({ lineHeight: r.lineHeight });
    data.page.push({ id: 0, file: '' });
    for (const c of r.chars) {
        data.char.push({ id: c.id, page: 0, x: c.x, y: c.y, width: c.w, height: c.h, xoffset: c.xoffset, yoffset: c.yoffset, xadvance: c.xadvance });
    }
    for (const k of r.kernings) {
        data.kerning.push({ first: k.first, second: k.second, amount: k.amount });
    }
    // The atlas texture is shared with the atlas view, so the font does not own it.
    PIXI.BitmapFont.install(data, atlasTexture, false);
}

let previewOverlay = null;

function drawPreview() {
    clearContainer(preview.root);
    previewText = null;
    if (!state.result) {
        $('anchorInfo').textContent = '';
        preview.app.render();
        return;
    }
    previewBaseline = new PIXI.Graphics();
    previewOverlay = new PIXI.Container();
    previewText = new PIXI.BitmapText(state.settings.message_UTF8 || '', { fontName: PREVIEW_FONT });
    preview.root.addChild(previewBaseline, previewText, previewOverlay);
    layoutPreview();
}

const median = (arr) => {
    const a = [...arr].sort((x, y) => x - y);
    return a.length ? a[Math.floor(a.length / 2)] : 0;
};

/**
 * Vertical metrics in line coordinates (0 = top of the line box, lineHeight = its bottom).
 * "font": typical glyph (median top / bottom), stable whatever the message is.
 * "message": real bounds of the chars in the message.
 */
function fontHeightMetrics() {
    const r = state.result;
    const byId = new Map(r.glyphs.map((g) => [g.id, g]));
    const inMessage = Array.from(state.settings.message_UTF8 || '')
        .map((c) => byId.get(c.codePointAt(0)))
        .filter(Boolean);
    let top;
    let bottom;
    if ($('heightFrom').value === 'message' && inMessage.length) {
        top = Math.min(...inMessage.map((g) => g.yoffset));
        bottom = Math.max(...inMessage.map((g) => g.yoffset + g.h));
    } else {
        top = median(r.glyphs.map((g) => g.yoffset));
        bottom = median(r.glyphs.map((g) => g.yoffset + g.h));
    }
    // Drawing extents, so tall or low glyphs of the message are not cut off.
    const minY = Math.min(0, top, ...inMessage.map((g) => g.yoffset));
    const maxY = Math.max(r.lineHeight, bottom, ...inMessage.map((g) => g.yoffset + g.h));
    return { top, bottom, minY, maxY };
}

/**
 * Pixi 6 BitmapText: textHeight = lines * lineHeight, so anchor.y = 0.5 sits at lineHeight / 2.
 * Changing lineHeight by d moves the glyphs by d but the anchor only by d / 2, so the anchor
 * is in the middle of the font height when lineHeight = 2 * lineHeight - 2 * center.
 */
function anchorAnalysis() {
    const lh = state.result.lineHeight;
    const m = fontHeightMetrics();
    const center = (m.top + m.bottom) / 2;
    const anchorY = lh / 2;
    return { ...m, lh, center, anchorY, offset: anchorY - center, idealLineHeight: Math.round(2 * lh - 2 * center) };
}

function overlayLabel(text, x, y, color, align = 'left') {
    const t = crispText(text, { fontSize: 12, fill: color });
    // No fractional anchor: position the top-left corner on a whole device pixel.
    t.position.set(snap(align === 'right' ? x - t.width : x), snap(y - t.height / 2));
    previewOverlay.addChild(t);
    return t;
}

function layoutPreview() {
    if (!previewText) {
        preview.app.render();
        return;
    }
    const w = preview.host.clientWidth;
    const h = preview.host.clientHeight;
    previewText.updateText();
    const a = anchorAnalysis();
    const lines = (state.settings.message_UTF8 || '').split('\n').length;
    const tw = Math.max(1, previewText.textWidth);
    const spanTop = a.minY;
    const spanBottom = a.maxY + (lines - 1) * a.lh;
    const th = Math.max(1, spanBottom - spanTop);
    const left = 24;
    const right = 190; // room for the labels
    const mode = $('previewScale').value;
    const k = mode === 'fit' ? Math.min(1, (w - left - right) / tw, (h - 60) / th) : Number(mode);
    const ox = left;
    const oy = Math.round((h - th * k) / 2 - spanTop * k);
    previewText.scale.set(k);
    previewText.position.set(ox, oy);

    const Y = (v) => snap(oy + v * k);
    const YL = (v) => crisp(oy + v * k); // for 1px lines
    const textRight = ox + tw * k;
    const labelX = Math.min(w - 8, textRight + 16);
    const g = previewBaseline;
    g.clear();
    clearContainer(previewOverlay);

    // Line box: 0 .. Txt Line Height (what Pixi uses for height and anchor).
    g.lineStyle(1, 0xbdbdbd, 0.9);
    g.beginFill(0x000000, 0.12);
    g.drawRect(ox - 8, Y(0), tw * k + 16, a.lh * k);
    g.endFill();
    overlayLabel(`line top 0`, labelX, Y(0), 0xd0d0d0);
    overlayLabel(`Txt Line Height ${a.lh}`, labelX, Y(a.lh), 0xd0d0d0);

    // Font height band.
    g.lineStyle(0);
    g.beginFill(0x2a9df4, 0.16);
    g.drawRect(ox - 8, Y(a.top), tw * k + 16, (a.bottom - a.top) * k);
    g.endFill();
    g.lineStyle(1, 0x45b0ff, 1);
    g.moveTo(ox - 8, YL(a.top)).lineTo(textRight + 8, YL(a.top));
    g.moveTo(ox - 8, YL(a.bottom)).lineTo(textRight + 8, YL(a.bottom));
    // Height dimension on the left.
    const dx = crisp(ox - 14);
    g.moveTo(dx, YL(a.top)).lineTo(dx, YL(a.bottom));
    g.moveTo(dx - 4, YL(a.top)).lineTo(dx + 4, YL(a.top));
    g.moveTo(dx - 4, YL(a.bottom)).lineTo(dx + 4, YL(a.bottom));
    const fh = a.bottom - a.top;
    overlayLabel(`font height ${fh}`, labelX, Y(a.top) + (Math.abs(Y(a.top) - Y(0)) < 14 ? 14 : 0), 0x6fc3ff);

    // Visual center of the font.
    g.lineStyle(1, 0x45b0ff, 1);
    for (let x = ox - 8; x < textRight + 8; x += 10) {
        g.moveTo(x, YL(a.center)).lineTo(Math.min(x + 5, textRight + 8), Y(a.center));
    }
    drawMonoCells(g, ox, Y, k, a.lh);

    // Anchor 0.5 (red) with a cross at the text center.
    g.lineStyle(2, 0xff4d4d, 1);
    g.moveTo(ox - 8, YL(a.anchorY)).lineTo(textRight + 8, YL(a.anchorY));
    const cx = crisp(ox + (tw * k) / 2);
    g.moveTo(cx, YL(a.anchorY) - 10).lineTo(cx, YL(a.anchorY) + 10);
    g.beginFill(0xff4d4d, 1).drawCircle(cx, Y(a.anchorY), 4).endFill();

    const centered = Math.abs(a.offset) < 0.75;
    const centerLabelY = Y(a.center);
    let anchorLabelY = Y(a.anchorY);
    if (Math.abs(anchorLabelY - centerLabelY) < 14) {
        anchorLabelY = centerLabelY + (a.anchorY >= a.center ? 14 : -14);
    }
    overlayLabel(`font center ${Math.round(a.center)}`, labelX, centerLabelY, 0x6fc3ff);
    overlayLabel(`anchor 0.5 ${a.anchorY}`, labelX, anchorLabelY, centered ? 0x7dff7d : 0xff6b6b);

    const info = $('anchorInfo');
    if (centered) {
        info.textContent = `✔ Anchor 0.5 is in the middle of the font height (${fh}px).`;
        info.className = 'anchor-info ok';
    } else {
        const dir = a.offset > 0 ? 'below' : 'above';
        info.textContent = `Anchor 0.5 is ${Math.abs(a.offset).toFixed(1)}px ${dir} the middle of the font height (${fh}px).`;
        info.title = `Txt Line Height ${a.idealLineHeight} puts anchor 0.5 in the middle.`;
        info.className = 'anchor-info off';
    }
    $('btnCenterAnchor').disabled = centered;
    $('btnCenterAnchor').textContent = centered ? 'Anchor centered' : `Center anchor → ${a.idealLineHeight}`;
    preview.app.render();
}

/** Pen positions like Pixi 6 BitmapText: kerning of the previous char, then xadvance. */
function messageLayout() {
    const r = state.result;
    const byId = new Map(r.chars.map((c) => [c.id, c]));
    const kern = new Map(r.kernings.map((k) => [k.first + ',' + k.second, k.amount]));
    const out = [];
    let x = 0;
    let line = 0;
    let prev = null;
    for (const ch of Array.from(state.settings.message_UTF8 || '')) {
        if (ch === '\n') {
            x = 0;
            line++;
            prev = null;
            continue;
        }
        const c = byId.get(ch.codePointAt(0));
        if (!c) {
            continue;
        }
        if (prev !== null) {
            x += kern.get(prev + ',' + c.id) || 0;
        }
        out.push({ c, x, line });
        x += c.xadvance;
        prev = c.id;
    }
    return out;
}

/** Orange box per monospaced char of the message: its cell (Mono Width) over the line box. */
function drawMonoCells(g, ox, Y, k, lh) {
    const r = state.result;
    if (!r.monoWidth) {
        return;
    }
    const monoIds = new Set(r.glyphs.filter((gl) => gl.mono).map((gl) => gl.id));
    let n = 0;
    for (const p of messageLayout()) {
        if (!monoIds.has(p.c.id)) {
            continue;
        }
        const x0 = crisp(ox + p.x * k);
        const x1 = crisp(ox + (p.x + r.monoWidth) * k) - 1;
        const y0 = crisp(Y(p.line * lh));
        const y1 = crisp(Y((p.line + 1) * lh)) - 1;
        g.lineStyle(0);
        g.beginFill(0xffa040, n++ % 2 ? 0.07 : 0.14);
        g.drawRect(x0, y0, x1 - x0, y1 - y0);
        g.endFill();
        g.lineStyle(1, 0xffa040, 0.9);
        g.drawRect(x0, y0, x1 - x0, y1 - y0);
    }
    if (n) {
        overlayLabel(`mono width ${r.monoWidth}${state.settings.txtMonoWidth > 0 ? '' : ' (auto)'}`, ox, Y(0) - 12, 0xffb060);
    }
}

function setMonoWidth(value) {
    const v = Math.max(0, Math.round(Number(value) || 0));
    if (v === state.settings.txtMonoWidth) {
        return;
    }
    state.settings.txtMonoWidth = v;
    if (draft) {
        draft.txtMonoWidth = v;
    }
    storeSettings();
    regenerate();
    if (!$('settingsDialog').classList.contains('hidden')) {
        renderPropGrid();
    }
}

function setLineHeight(value) {
    const v = Math.max(1, Math.round(Number(value) || 0));
    if (v === state.settings.txtLineHeight) {
        return;
    }
    state.settings.txtLineHeight = v;
    if (draft) {
        draft.txtLineHeight = v;
    }
    storeSettings();
    regenerate();
    if (!$('settingsDialog').classList.contains('hidden')) {
        renderPropGrid();
    }
}

// ---------------------------------------------------------------- generate

function regenerate() {
    state.result = null;
    state.error = null;
    if (state.source) {
        try {
            state.result = generateFont(state.source, state.settings);
        } catch (err) {
            state.error = err.message;
        }
    }
    if (atlasTexture) {
        atlasTexture.destroy(true);
        atlasTexture = null;
    }
    if (state.result) {
        atlasTexture = imageToTexture(state.result.atlas);
        installPreviewFont();
    }
    drawStrip();
    drawAtlas();
    drawPreview();
    updateStatus();
}

function outputInfo() {
    if (!state.sourcePath) {
        return null;
    }
    return resolveOutput(state.sourcePath, state.settings);
}

function updateStatus() {
    const r = state.result;
    const out = outputInfo();
    if (!state.source) {
        $('status').textContent = 'Open or drop a PNG with the glyphs in one row (or several rows), separated by transparent space.';
    } else if (state.error) {
        $('status').textContent = 'Error: ' + state.error;
    } else {
        $('status').innerHTML = '';
        $('status').append(`Save this ${r.texW}x${r.texH} Bitmap Font, ${r.chars.length} chars as `);
        const b = document.createElement('b');
        b.textContent = `${path.basename(out.pngPath)} / ${path.basename(out.dataPath)}` + (state.settings.fileGenerate2x ? ` (1x) + ${out.base}@2x (100%)` : '');
        $('status').append(b, ' ?');
        $('status').title = `${out.pngPath}\n${out.dataPath}`;
    }
    const warnings = r ? r.warnings : [];
    $('warnings').textContent = warnings.join('  ');
    $('warnings').title = warnings.join('\n');
    $('btnSave').disabled = !r;
    $('btnSaveAs').disabled = !r;
    $('fileLabel').textContent = state.sourcePath
        ? state.sourcePath + (state.settingsPath ? '   ·   settings: ' + path.basename(state.settingsPath) : '')
        : 'Drop a PNG, a settings file or a .txt (sets Txt Chars) anywhere in the window';
    if (document.activeElement !== $('message')) {
        $('message').value = state.settings.message_UTF8;
    }
    if (document.activeElement !== $('lineHeight')) {
        $('lineHeight').value = state.settings.txtLineHeight;
    }
    document.querySelectorAll('.mono-ctl').forEach((el) => el.classList.toggle('hidden', !state.settings.txtMonospace));
    if (document.activeElement !== $('monoWidth')) {
        $('monoWidth').value = state.settings.txtMonoWidth || ''; // empty shows the auto width placeholder
    }
    $('monoWidth').placeholder = r && r.monoAutoWidth ? String(r.monoAutoWidth) : '';
}

// ---------------------------------------------------------------- files

function openPng(filePath) {
    try {
        const img = loadPng(filePath);
        state.source = img;
        state.sourcePath = filePath;
        localStorage.setItem('lastFile', filePath);
        if (stripTexture) {
            stripTexture.destroy(true);
        }
        stripTexture = imageToTexture(img);
        atlasView.userZoomed = false;
        watchSource(filePath);
        regenerate();
    } catch (err) {
        toast('Cannot open ' + path.basename(filePath) + ': ' + err.message, true);
    }
}

/** Reload automatically when the PNG is re-exported from Photoshop. */
function watchSource(filePath) {
    if (state.watching) {
        fs.unwatchFile(state.watching);
    }
    state.watching = filePath;
    let timer = null;
    fs.watchFile(filePath, { interval: 700 }, (cur, prev) => {
        if (cur.mtimeMs === prev.mtimeMs || !cur.size) {
            return;
        }
        clearTimeout(timer);
        timer = setTimeout(() => {
            try {
                const img = loadPng(filePath);
                state.source = img;
                if (stripTexture) {
                    stripTexture.destroy(true);
                }
                stripTexture = imageToTexture(img);
                regenerate();
                toast('Reloaded ' + path.basename(filePath));
            } catch (err) {
                // file still being written, the next change event will retry
            }
        }, 300);
    });
}

function loadSettings(filePath) {
    try {
        state.settings = parseSettings(fs.readFileSync(filePath, 'utf8'));
        state.settingsPath = filePath;
        storeSettings();
        regenerate();
        if (!$('settingsDialog').classList.contains('hidden')) {
            renderPropGrid();
        }
        toast('Settings loaded from ' + path.basename(filePath));
    } catch (err) {
        toast(err.message, true);
    }
}

/** A .txt with phrases sets Txt Chars to its unique characters. */
function loadTxtChars(filePath) {
    try {
        const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
        const unique = [...new Set(Array.from(text).filter((c) => !/\s/.test(c)))].join('');
        if (!unique) {
            throw new Error('no characters in the file');
        }
        state.settings.txtChars_UTF8 = unique;
        storeSettings();
        regenerate();
        if (!$('settingsDialog').classList.contains('hidden')) {
            draft = { ...state.settings };
            renderPropGrid();
        }
        copyText(unique);
        toast(`Txt Chars set to ${Array.from(unique).length} chars (copied to the clipboard)`);
    } catch (err) {
        toast('Cannot read ' + path.basename(filePath) + ': ' + err.message, true);
    }
}

function openFiles(files) {
    const txt = files.find((f) => /\.txt$/i.test(f));
    if (txt) {
        loadTxtChars(txt);
    }
    const settingsFile = files.find((f) => /\.(json|sbx)$/i.test(f));
    const png = files.find((f) => /\.png$/i.test(f));
    if (settingsFile) {
        loadSettings(settingsFile);
    }
    if (png) {
        openPng(png);
    }
}

function save(outPath) {
    if (!state.result) {
        return;
    }
    try {
        const written = exportFont(state.source, state.sourcePath, state.settings, { result: state.result, outPath });
        toast('Saved ' + written.map((f) => path.basename(f)).join(', '));
    } catch (err) {
        toast('Save failed: ' + err.message, true);
    }
}

let toastTimer = null;
function toast(text, isError = false) {
    const el = $('toast');
    el.textContent = text;
    el.classList.toggle('error', isError);
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), isError ? 6000 : 2500);
}

// ---------------------------------------------------------------- settings dialog

const FIELDS = {
    template: { label: 'Template', type: 'template' },
    fileFormatLoop: { label: 'File Format Loop', type: 'template-text' },
    fileFormatLoopKerning: { label: 'File Format Loop Kerning', type: 'template-text' },
    fileFormatOuter: { label: 'File Format Outer', type: 'template-text' },
    fileGenerate2x: { label: 'File Generate 2x', type: 'bool', tip: 'The PNG is the @2x design: saves a half size font as <name>.png/.xml and the 100% font as <name>@2x.png/.xml' },
    fileName: { label: 'File Name', type: 'text', accent: true, tip: '@fileOriginalName = PNG name without extension. The extension picks the data file type.' },
    kerningBuildPairs: { label: 'Kerning Build Pairs', type: 'bool', accent: true, tip: 'Build optical kerning pairs (needs Kerning Rays > 0) for the Kerning Pairs whose chars are both in Txt Chars' },
    kerningPairs_UTF8: { label: 'Kerning Pairs', type: 'text' },
    kerningRays: { label: 'Kerning Rays', type: 'number', tip: 'Rays per gap for optical kerning. More = more accurate, slower. 6-8 is a good value.' },
    kerningValue: { label: 'Kerning Value', type: 'number', accent: true, tip: 'Extra pixels between every character (added to xadvance), negative = tighter. Also @kerning in templates.' },
    mergeBlobSize: { label: 'Merge Blob Size', type: 'number', tip: 'Transparent gaps up to this many pixels do not split a glyph' },
    message_UTF8: { label: 'Message', type: 'text', accent: true, tip: 'Preview text. Chars that are not in the font are left out.' },
    texExtrudeSize: { label: 'Tex Extrude Size', type: 'number', tip: 'Repeat the glyph edge pixels this many times around each glyph' },
    texMaxSize: { label: 'Tex Max Size', type: 'number' },
    texPadding: { label: 'Tex Padding', type: 'number', tip: 'Pixels between glyphs in the texture' },
    texPowerOfTwo: { label: 'Tex Power Of Two', type: 'bool' },
    txtChars_UTF8: { label: 'Txt Chars', type: 'text', tip: 'Chars for the glyphs of the PNG, left to right, top to bottom' },
    txtLineHeight: { label: 'Txt Line Height', type: 'number', accent: true, tip: 'Pixels between lines (lineHeight), usually ~120-130% of the font height. Glyph bottoms on the baseline end at this y.' },
    txtMonospace: { label: 'Txt Monospace', type: 'bool', tip: 'The Mono Chars (all chars when empty) get the same width (xadvance) and are centered in it' },
    txtMonoChars_UTF8: { label: 'Txt Mono Chars', type: 'text', accent: true, tip: 'Chars that are monospaced, e.g. 0123456789. Empty = all chars. The others keep their own width.' },
    txtMonoWidth: { label: 'Txt Mono Width', type: 'number', accent: true, tip: 'Cell width (xadvance) of the monospaced chars. 0 = the widest of them. xoffset = (width - glyph width) / 2, rounded down.' },
    txtSpaceWidth: { label: 'Txt Space Width', type: 'number' },
    txtTabSizeSpaces: { label: 'Txt Tab Size Spaces', type: 'number', tip: 'A tab is this many spaces wide' },
};

const LAYOUT = {
    basic: [
        ['txtChars_UTF8', 'message_UTF8'],
        ['txtLineHeight', 'txtSpaceWidth'],
        ['txtMonospace', 'txtMonoChars_UTF8', 'txtMonoWidth'],
        ['texPadding', 'mergeBlobSize'],
        ['template', 'fileName'],
    ],
    advanced: [
        ['template', 'fileFormatLoop', 'fileFormatLoopKerning', 'fileFormatOuter', 'fileGenerate2x', 'fileName'],
        ['kerningBuildPairs', 'kerningPairs_UTF8', 'kerningRays', 'kerningValue'],
        ['mergeBlobSize'],
        ['message_UTF8'],
        ['texExtrudeSize', 'texMaxSize', 'texPadding', 'texPowerOfTwo'],
        ['txtChars_UTF8', 'txtLineHeight', 'txtMonospace', 'txtMonoChars_UTF8', 'txtMonoWidth', 'txtSpaceWidth', 'txtTabSizeSpaces'],
    ],
};

let draft = null;
let activeTab = 'advanced';

/** Template strings keep \t as two chars; real CR/LF are shown as \r / \n so they stay editable. */
const showTemplate = (v) => v.replace(/\r/g, '\\r').replace(/\n/g, '\\n');

function openSettings() {
    draft = { ...state.settings };
    renderPropGrid();
    $('settingsDialog').classList.remove('hidden');
}

function renderPropGrid() {
    if (!draft || $('settingsDialog').classList.contains('hidden')) {
        draft = { ...state.settings };
    }
    const grid = $('propGrid');
    grid.innerHTML = '';
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === activeTab));
    for (const group of LAYOUT[activeTab]) {
        const gEl = document.createElement('div');
        gEl.className = 'group';
        for (const key of group) {
            gEl.appendChild(renderField(key));
        }
        grid.appendChild(gEl);
    }
}

function renderField(key) {
    const f = FIELDS[key];
    const row = document.createElement('div');
    row.className = 'prop-row';
    const lab = document.createElement('label');
    lab.textContent = f.label;
    if (f.accent) {
        lab.classList.add('accent');
    }
    if (f.tip) {
        row.title = f.tip;
    }
    row.appendChild(lab);
    let input;
    if (f.type === 'template') {
        input = document.createElement('select');
        const current = detectTemplate(draft);
        for (const [k, t] of Object.entries(TEMPLATES)) {
            input.add(new Option(t.label, k, false, k === current));
        }
        if (!current) {
            input.add(new Option('Modified…', '', true, true));
        }
        input.addEventListener('change', () => {
            const t = TEMPLATES[input.value];
            if (!t) {
                return;
            }
            draft.fileFormatLoop = t.fileFormatLoop;
            draft.fileFormatLoopKerning = t.fileFormatLoopKerning;
            draft.fileFormatOuter = t.fileFormatOuter;
            draft.fileName = draft.fileName.replace(/\.[^.]*$/, '') + '.' + t.ext;
            renderPropGrid();
        });
    } else if (f.type === 'bool') {
        input = document.createElement('select');
        input.add(new Option('false', 'false', false, !draft[key]));
        input.add(new Option('true', 'true', false, !!draft[key]));
        input.addEventListener('change', () => {
            draft[key] = input.value === 'true';
            markChanged(row, key);
        });
    } else if (f.type === 'number') {
        input = document.createElement('input');
        input.type = 'number';
        input.value = draft[key];
        input.addEventListener('input', () => {
            draft[key] = Number(input.value);
            markChanged(row, key);
        });
    } else if (f.type === 'template-text') {
        input = document.createElement('textarea');
        input.spellcheck = false;
        input.value = showTemplate(draft[key]);
        input.addEventListener('input', () => {
            draft[key] = input.value;
            markChanged(row, key);
        });
        input.addEventListener('blur', () => renderPropGrid());
    } else {
        input = document.createElement('input');
        input.type = 'text';
        input.spellcheck = false;
        input.value = draft[key];
        input.addEventListener('input', () => {
            draft[key] = input.value;
            markChanged(row, key);
        });
    }
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !(input.tagName === 'TEXTAREA' && e.shiftKey)) {
            e.preventDefault();
            applySettings();
        }
    });
    row.appendChild(input);
    markChanged(row, key);
    return row;
}

function markChanged(row, key) {
    if (key in DEFAULTS) {
        row.classList.toggle('changed', String(draft[key]) !== String(state.settings[key]));
    }
}

function applySettings() {
    if (!draft) {
        return;
    }
    // Template text was edited with visible escapes; they are unescaped on export anyway.
    state.settings = normalize(draft);
    draft = { ...state.settings };
    storeSettings();
    regenerate();
    renderPropGrid();
}

function cmdLine() {
    const s = normalize(draft || state.settings);
    const q = (v) => '"' + String(v).replace(/"/g, '\\"') + '"';
    const parts = ['node', 'scripts/cli.js', q(state.sourcePath || 'path/to/bitmap.png')];
    if (state.settingsPath) {
        parts.push('--settings', q(state.settingsPath));
    }
    let base = normalize({});
    try {
        base = state.settingsPath ? parseSettings(fs.readFileSync(state.settingsPath, 'utf8')) : base;
    } catch {
        // settings file moved or broken: list every changed key against the defaults
    }
    for (const k of Object.keys(DEFAULTS)) {
        if (String(s[k]) !== String(base[k])) {
            parts.push('--set', q(k + '=' + s[k]));
        }
    }
    return parts.join(' ');
}

function showText(title, text) {
    $('textDialogTitle').textContent = title;
    $('textDialogBody').textContent = text;
    $('textDialog').classList.remove('hidden');
}

const HELP = `Fontfurna — Bitmap Font generator

1. "Copy Chars" puts Txt Chars on the clipboard: paste them as text in Photoshop,
   style them, keep the glyphs separated by fully transparent space (several rows
   are fine for big sets) and save a PNG.
   Tip: drop a .txt with phrases to set Txt Chars to its unique characters.
2. Open / drop the PNG. Every glyph is cut out at the transparent columns and gets
   the next char of "Txt Chars" (left to right, top to bottom).
   Red boxes = glyphs with a char, gray "?" = glyphs without one (not exported).
   Yellow line = baseline (the most common glyph bottom).
3. Set "Txt Line Height": glyph bottoms on the baseline land on this y,
   yoffset = glyphTop - baseline + lineHeight.
4. Kerning Value adds space between all chars. Kerning Build Pairs + Kerning Rays
   (6-8) build optical kerning pairs for the listed Kerning Pairs.
   File Generate 2x: the PNG is the @2x design; saves the half size font under the
   normal name and the 100% font as <name>@2x.
5. Save Font writes <File Name>.xml + .png next to the PNG. The PNG reloads by
   itself when you re-export it from Photoshop.

Settings: Import / Export in the Settings dialog, or drop a settings file.

Template variables
  Outer:    @fileName (full path, no extension)  @fileShortName (name only)
            @advanceY (line height)  @texW  @texH  @count  @padding
            @kerning (Kerning Value)  @loop  @kernPairCount  @kernLoop
  Loop:     @id  @x  @y  @w  @h  @sx (xoffset)  @sy (yoffset)  @advanceX
            @advanceY  @letter
  Kerning:  @kernPairIdA  @kernPairIdB  @kernPairAmount
  \\t \\n \\r in templates become tab / newline / carriage return.

Command line (no window):
  node scripts/cli.js bitmap.png --settings <settings file> [--set txtLineHeight=190]

Keys: Ctrl+O open, Ctrl+S save, F12 dev tools.`;

// ---------------------------------------------------------------- events

$('btnOpen').addEventListener('click', async () => {
    const [file] = await ipcRenderer.invoke('dialog:open', { filters: [{ name: 'PNG', extensions: ['png'] }], properties: ['openFile'] });
    if (file) {
        openPng(file);
    }
});

async function pickSettings() {
    const [file] = await ipcRenderer.invoke('dialog:open', { filters: [{ name: 'Settings', extensions: ['json', 'sbx'] }], properties: ['openFile'] });
    if (file) {
        loadSettings(file);
    }
}
$('btnLoadSettings').addEventListener('click', pickSettings);
$('btnImportSettings').addEventListener('click', pickSettings);

$('btnExportSettings').addEventListener('click', async () => {
    // Always JSON; an imported old .sbx is offered as <same name>.json next to it.
    const defaultPath = state.settingsPath
        ? state.settingsPath.replace(/\.[^.\\/]*$/, '') + '.json'
        : (state.sourcePath ? path.join(path.dirname(state.sourcePath), 'settings.json') : 'settings.json');
    const file = await ipcRenderer.invoke('dialog:save', { defaultPath, filters: [{ name: 'Settings', extensions: ['json'] }] });
    if (file) {
        fs.writeFileSync(file, serializeSettings(draft || state.settings), 'utf8');
        state.settingsPath = file;
        updateStatus();
        toast('Settings saved to ' + path.basename(file));
    }
});

$('btnAutoFit').addEventListener('click', () => {
    if (!state.source) {
        toast('Open a PNG first', true);
        return;
    }
    state.settings = autoFitSettings(state.source, state.settings);
    storeSettings();
    regenerate();
    if (!$('settingsDialog').classList.contains('hidden')) {
        draft = { ...state.settings };
        renderPropGrid();
    }
    toast(`Line height ${state.settings.txtLineHeight} (130% of the capital height), space width ${state.settings.txtSpaceWidth}`);
});

$('btnSettings').addEventListener('click', openSettings);
$('btnCopyChars').addEventListener('click', () => {
    copyText(state.settings.txtChars_UTF8);
    toast('Txt Chars copied: paste them as text in Photoshop');
});
$('btnApply').addEventListener('click', applySettings);
$('btnSave').addEventListener('click', () => save());
$('btnSaveAs').addEventListener('click', async () => {
    const out = outputInfo();
    const file = await ipcRenderer.invoke('dialog:save', {
        defaultPath: out ? out.dataPath : undefined,
        filters: [{ name: 'Font data', extensions: ['xml', 'fnt', 'txt'] }],
    });
    if (file) {
        save(file);
    }
});
$('btnHelp').addEventListener('click', () => showText('Help', HELP));
$('btnSettingsHelp').addEventListener('click', () => showText('Help', HELP));
$('btnCmd').addEventListener('click', () => showText('Command line', cmdLine()));
$('btnTextCopy').addEventListener('click', () => {
    copyText($('textDialogBody').textContent);
    toast('Copied');
});

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    activeTab = t.dataset.tab;
    renderPropGrid();
}));
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => {
    b.closest('.dialog').classList.add('hidden');
}));

$('message').addEventListener('input', () => {
    state.settings.message_UTF8 = $('message').value;
    storeSettings();
    if (draft) {
        draft.message_UTF8 = state.settings.message_UTF8;
    }
    if (state.result) {
        drawPreview();
    }
});
$('previewScale').addEventListener('change', layoutPreview);
$('heightFrom').addEventListener('change', layoutPreview);
$('lineHeight').addEventListener('input', () => setLineHeight($('lineHeight').value));
$('lineHeight').addEventListener('wheel', (e) => {
    if (document.activeElement === $('lineHeight')) {
        return; // the browser already steps a focused number field
    }
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    setLineHeight(state.settings.txtLineHeight + (e.deltaY < 0 ? step : -step));
}, { passive: false });
$('monoWidth').addEventListener('input', () => setMonoWidth($('monoWidth').value));
$('monoWidth').addEventListener('wheel', (e) => {
    if (document.activeElement === $('monoWidth')) {
        return;
    }
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    // From auto (0) start at the current auto width.
    const cur = state.settings.txtMonoWidth || (state.result && state.result.monoAutoWidth) || 0;
    setMonoWidth(cur + (e.deltaY < 0 ? step : -step));
}, { passive: false });
$('btnCenterAnchor').addEventListener('click', () => {
    if (state.result) {
        setLineHeight(anchorAnalysis().idealLineHeight);
    }
});

window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        $('btnOpen').click();
    } else if (e.key === 'Escape') {
        document.querySelectorAll('.dialog').forEach((d) => d.classList.add('hidden'));
    }
});

// drag & drop
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('dragging');
});
window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) {
        document.body.classList.remove('dragging');
    }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    openFiles([...e.dataTransfer.files].map((f) => (webUtils ? webUtils.getPathForFile(f) : f.path)).filter(Boolean));
});

ipcRenderer.on('open-files', (e, files) => openFiles(files));

// ---------------------------------------------------------------- updates (GitHub releases)

let updateInfo = null;
let updating = false;

function showUpdate(info) {
    updateInfo = info;
    const btn = $('btnUpdate');
    btn.classList.toggle('hidden', !info.available);
    if (info.available && !updating) {
        btn.textContent = `⬆ Update to ${info.latest}`;
        btn.title = info.canInstall
            ? `Fontfurna ${info.latest} is out (you have ${info.current}). Click to download it and restart.`
            : `Fontfurna ${info.latest} is out (you have ${info.current}). Click to open the releases page.`;
    }
}

async function checkForUpdates(manual) {
    try {
        const info = await ipcRenderer.invoke('update:check');
        showUpdate(info);
        if (manual) {
            toast(info.available
                ? `Fontfurna ${info.latest} is available (you have ${info.current}).`
                : info.latest ? `You have the latest version (${info.current}).` : 'No release found on GitHub yet.');
        }
    } catch (err) {
        if (manual) {
            toast('Update check failed: ' + err.message, true);
        }
    }
}

$('appVersion').addEventListener('click', () => checkForUpdates(true));
$('btnUpdate').addEventListener('click', async () => {
    if (!updateInfo || updating) {
        return;
    }
    if (!updateInfo.canInstall) {
        ipcRenderer.invoke('update:page');
        return;
    }
    if (!confirm(`Download Fontfurna ${updateInfo.latest} and restart?\n\nThe new exe replaces this one in the same folder.`)) {
        return;
    }
    updating = true;
    const btn = $('btnUpdate');
    btn.disabled = true;
    btn.textContent = 'Downloading…';
    try {
        await ipcRenderer.invoke('update:install');
        btn.textContent = 'Restarting…';
    } catch (err) {
        updating = false;
        btn.disabled = false;
        showUpdate(updateInfo);
        toast('Update failed: ' + err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true);
    }
});
ipcRenderer.on('update:progress', (e, p) => {
    if (updating) {
        $('btnUpdate').textContent = p.percent >= 0 ? `Downloading ${p.percent}%` : `Downloading ${(p.received / 1048576).toFixed(0)} MB`;
    }
});
ipcRenderer.invoke('app:version').then((v) => {
    $('appVersion').textContent = 'v' + v;
});
setTimeout(() => checkForUpdates(false), 3000);

// ---------------------------------------------------------------- start

updateStatus();
const last = localStorage.getItem('lastFile');
if (last && fs.existsSync(last)) {
    openPng(last);
}
