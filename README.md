# Fontfurna

Генератор на bitmap шрифтове, заместител на ShoeBox (Bitmap Font plugin). Чете и пише същите `.sbx` настройки и експортира същия XML формат. Прегледът се рендерира с PixiJS 6.5.9 (`BitmapText`), както в игрите.

## Стартиране

```
npm install
npm start                      # празен прозорец
npm start -- path/bitmap.png   # директно с PNG (може и .sbx след него)
```

PNG, `.sbx` и `.txt` могат да се пуснат и с drag & drop в прозореца. `.txt` с фрази задава Txt Chars на уникалните им символи (като в ShoeBox). **Copy Chars** копира Txt Chars в clipboard-а, за да ги поставиш като текст в Photoshop. Последният PNG се отваря при старт и се презарежда сам, когато го експортнеш наново от Photoshop.

## Как работи

1. Глифовете са на един ред (или няколко), разделени с изцяло прозрачно пространство.
2. Всеки глиф получава следващия символ от **Txt Chars** (отляво надясно, отгоре надолу). Глифове без символ се маркират с `?` и не се експортират.
3. Baseline = най-честото долно ниво на глифовете (жълтата линия).
   `yoffset = top - baseline + Txt Line Height`, `xadvance = width`, също като ShoeBox.
4. **Save Font** записва `<File Name>.xml` + `.png` до изходния PNG.

## Височина на шрифта и anchor

Прегледът вдясно показва:
- **сивата рамка**: line box 0…Txt Line Height. Pixi 6 смята височината на BitmapText = редове × lineHeight.
- **синята лента**: височината на шрифта (типичен глиф или реалните граници на Message, избира се от "Font height from").
- **синята пунктирана линия**: средата на шрифта.
- **червената линия**: `anchor.y = 0.5` (lineHeight / 2). Става зелена, когато е в средата.

Line Height се променя директно под прегледа (колелцето ±1, Shift+колелце ±10). **Center anchor → N** задава стойността, при която anchor 0.5 е точно в средата на шрифта.

## Команден ред

```
npm run cli -- bitmap.png --sbx "shoe box settings.sbx" --set txtLineHeight=190 [--out out/name.xml]
```

## Настройки

Всички полета от ShoeBox са налични (Basic / Advanced). Шаблоните поддържат `@fileName` (пълен път без разширение, както в ShoeBox) и допълнително `@fileShortName` (само името). Template **XML (relative page file)** записва само името на PNG-то в `<page file>`.

- **Kerning Value**: допълнителни пиксели между всички символи (добавя се към xadvance). Достъпно е и като `@kerning` в шаблона.
- **Kerning Build Pairs + Kerning Rays**: оптичен kerning за двойките от Kerning Pairs, на които и двата символа ги има. Лъчите мерят празния "обем" между двата глифа и двойката се изравнява спрямо типичната празнина на шрифта. Добра стойност за Rays е 6-8.
- **Txt Monospace + Txt Mono Chars + Txt Mono Width**: символите от Mono Chars (например `0123456789`) получават еднаква ширина. Ако Mono Chars е празно, ширината е еднаква за всички символи, както в ShoeBox. Останалите символи, например `,` и `.`, запазват собствената си ширина. Mono Width е xadvance-ът на клетката. При 0 се взема най-широкият от избраните символи. `xoffset = floor((Mono Width - width) / 2)`. Mono Width се сменя и под прегледа, където клетките са очертани в оранжево. Колелцето сменя с ±1, а Shift+колелце с ±10. С File Generate 2x половинката получава Mono Width / 2.
- **File Generate 2x**: PNG-то е @2x дизайн. Записва шрифт в половин размер с нормалното име и 100% шрифт като `<name>@2x`.
- **Auto fit Settings**: Line Height = 130% от височината на главните букви, Space Width = половината от медианата на ширините.
- Допълнителни променливи в шаблоните: `@padding` и `@kerning` във външния шаблон, `@advanceY` в loop-а.

## Иконка

`build/icon.svg` е източникът. `npm run icon` генерира `build/icon.png` и `build/icon.ico` от него.

## Portable exe

```
npm run dist
```

Резултатът е `release/Fontfurna-<версия>-portable.exe`: един файл, без инсталация. Build-ът минава във временна папка извън проекта, защото VS Code заключва `.asar` файловете в отворения workspace и electron-builder гърми с `EBUSY`.

## Обновления

Програмата проверява за нова версия 3 секунди след старт, в последния release на https://github.com/martinnikolov93/fontfurna/releases. Хранилището трябва да е public. Когато има по-нова версия, долу вдясно се появява зелен бутон **⬆ Update to X.Y.Z**. Той сваля новото portable exe в папката на текущото, затваря програмата, подменя файла и пуска новата версия. Старото exe се изтрива. Ако не стане, пише се лог в `%TEMP%\fontfurna-update.log`. Цъкването на номера на версията (`v1.3.0`) проверява ръчно.

Release се пуска така:

1. Вдигаш `"version"` в `package.json`, после правиш commit и push.
2. `npm run release` или `npm run release -- --notes "Какво е новото"`.

Скриптът проверява, че всичко е commit-нато и push-нато, build-ва exe-то, създава release `v<версия>` в GitHub и качва `Fontfurna-<версия>-portable.exe`. За release-а трябва само този файл. `latest.yml` и `.blockmap` са за electron-updater, който не поддържа portable. Token-ът се взима от `GH_TOKEN`, а ако го няма, от GitHub логина, който git вече ползва.

За тест срещу локален сървър: `FONTFURNA_UPDATE_BASE=http://127.0.0.1:8123`.
