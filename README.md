# Fontfurna

A bitmap font generator. It slices a PNG into glyphs, maps them to the characters you give, packs them into a texture atlas and exports the font data (XML or BMFont text) plus the atlas PNG.

## Getting started

```
npm install
npm start                      # empty window
npm start -- path/bitmap.png   # open a PNG directly (optionally followed by a settings file)
```

You can also drag and drop a PNG, a settings file or a `.txt` onto the window. A `.txt` of phrases sets Txt Chars to their unique characters. **Copy Chars** copies Txt Chars to the clipboard, so you can paste them as text in Photoshop. The last PNG is reopened on start and reloads automatically when you export it again.

## How it works

1. Glyphs sit on one or more rows, separated by fully transparent space.
2. Each glyph gets the next character of **Txt Chars** (left to right, top to bottom). Glyphs without a character are marked with `?` and are not exported.
3. Baseline = the most common glyph bottom (the yellow line).
   `yoffset = top - baseline + Txt Line Height`, `xadvance = width`.
4. **Save Font** writes `<File Name>.xml` + `.png` next to the source PNG.

## Font height and anchor

The preview on the right shows:
- **grey box**: the line box, 0 to Txt Line Height. Pixi 6 calculates BitmapText height as lines × lineHeight.
- **blue band**: the font height (a typical glyph, or the real bounds of the Message; choose with "Font height from").
- **dashed blue line**: the middle of the font.
- **red line**: `anchor.y = 0.5` (lineHeight / 2). It turns green when it is in the middle.

Change Line Height right under the preview (wheel ±1, Shift+wheel ±10). **Center anchor → N** sets the value that puts anchor 0.5 exactly in the middle of the font.

## Command line

```
npm run cli -- bitmap.png --settings settings.json --set txtLineHeight=190 [--out out/name.xml]
```

## Settings

The settings dialog has Basic and Advanced tabs. **Export settings** saves them as a `.json` file (indented, easy to diff). **Import settings**, **Load settings…**, drag and drop and `--settings` load a settings file. Templates support `@fileName` (full path without extension) and `@fileShortName` (file name only). The **XML (relative page file)** template writes only the PNG file name into `<page file>`.

- **Kerning Value**: extra pixels between all characters (added to xadvance). Also available as `@kerning` in templates.
- **Kerning Build Pairs + Kerning Rays**: optical kerning for the Kerning Pairs whose characters are both in the font. Rays measure the empty "volume" between two glyphs, and each pair is adjusted towards the font's typical gap. 6-8 rays is a good value.
- **Txt Monospace + Txt Mono Chars + Txt Mono Width**: the Mono Chars (for example `0123456789`) get the same width. When Mono Chars is empty, all characters do. Other characters, such as `,` and `.`, keep their own width. Mono Width is the cell's xadvance; 0 means the widest of the selected characters. `xoffset = floor((Mono Width - width) / 2)`. Mono Width can also be changed under the preview, where the cells are outlined in orange (wheel ±1, Shift+wheel ±10). With File Generate 2x, the half-size font gets Mono Width / 2.
- **File Generate 2x**: the PNG is an @2x design. Saves a half-size font under the normal name and the 100% font as `<name>@2x`.
- **Auto fit Settings**: Line Height = 130% of the capital height, Space Width = half the median glyph width.
- Extra template variables: `@padding` and `@kerning` in the outer template, `@advanceY` in the loop.

## Icon

`build/icon.svg` is the source. `npm run icon` generates `build/icon.png`, `build/icon.ico` and `build/splash.bmp` from it. The portable exe shows the splash while it unpacks, so you can see it is starting.

## Portable exe

```
npm run dist
```

The result is `release/Fontfurna-<version>-portable.exe`: a single file, no installation. The build runs in a temp folder outside the project, because VS Code locks `.asar` files inside an open workspace and electron-builder fails with `EBUSY`.

To keep the exe small and quick to unpack, the build includes only the English Chromium locale and the CommonJS build of PixiJS (no browser/ESM builds, minified copies or source maps), uses maximum compression, and `scripts/after-pack.js` removes the WebGPU shader compiler (`dxcompiler.dll`), which the WebGL preview does not use.

## Updates

On start, the app checks the latest release at https://github.com/martinnikolov93/fontfurna/releases (the repository must be public). When a newer version exists, a green **⬆ Update to X.Y.Z** button appears at the bottom right. It downloads the new portable exe into the folder of the current one, closes the app, swaps the files and starts the new version; the old exe is deleted. If something goes wrong, a log is written to `%TEMP%\fontfurna-update.log`. Click the version number (`v1.3.0`) to check manually.

To publish a release:

1. Bump `"version"` in `package.json`, then commit and push.
2. Run `npm run release`, or `npm run release -- --notes "What's new"`.

The script checks that everything is committed and pushed, builds the exe, creates the GitHub release `v<version>` and uploads `Fontfurna-<version>-portable.exe`. That file is the only asset needed: `latest.yml` and `.blockmap` are for electron-updater, which does not support portable builds. The token comes from `GH_TOKEN`, or else from the GitHub login git already uses.

To test against a local server: `FONTFURNA_UPDATE_BASE=http://127.0.0.1:8123`.
