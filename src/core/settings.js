'use strict';

/**
 * Bitmap font settings.
 * Settings files are saved as JSON (.json). Older .sbx files are still read: they are one line,
 * a text prefix ending in "bitmapFontGenerator...:" followed by the same settings JSON.
 */

const DEFAULT_KERNING_PAIRS = "A' AC AG AO AQ AT AU AV AW AY BA BE BL BP BR BU BV BW BY CA CO CR DA DD DE DI DL DM DN DO DP DR DU DV DW DY EC EO FA FC FG FO F. F, GE GO GR GU HO IC IG IO JA JO KO L' LC LT LV LW LY LG LO LU M MG MO NC NG NO OA OB OD OE OF OH OI OK OL OM ON OP OR OT OU OV OW OX OY PA PE PL PO PP PU PY P. P, P; P: QU RC RG RY RT RU RV RW RY SI SM ST SU TA TC TO UA UC UG UO US VA VC VG VO VS WA WC WG WO YA YC YO YS ZO Ac Ad Ae Ag Ao Ap Aq At Au Av Aw Ay Bb Bi Bk Bl Br Bu By B. B, Ca Cr C. C, Da D. D, Eu Ev Fa Fe Fi Fo Fr Ft Fu Fy F. F, F; F: Gu He Ho Hu Hy Ic Id Iq Io It Ja Je Jo Ju J. J, Ke Ko Ku Lu Ly Ma Mc Md Me Mo Nu Na Ne Ni No Nu N. N, Oa Ob Oh Ok Ol O. O, Pa Pe Po Rd Re Ro Rt Ru Si Sp Su S. S, Ta Tc Te Ti To Tr Ts Tu Tw Ty T. T, T; T: Ua Ug Um Un Up Us U. U, Va Ve Vi Vo Vr Vu V. V, V; V: Wd Wi Wm Wr Wt Wu Wy W. W, W; W: Xa Xe Xo Xu Xy Yd Ye Yi Yp Yu Yv Y. Y, Y; Y: ac ad ae ag ap af at au av aw ay ap bl br bu by b. b, ca ch ck da dc de dg do dt du dv dw dy d. d, ea ei el em en ep er et eu ev ew ey e. e, fa fe ff fi fl fo f. f, ga ge gh gl go gg g. g, hc hd he hg ho hp ht hu hv hw hy ic id ie ig io ip it iu iv ja je jo ju j. j, ka kc kd ke kg ko la lc ld le lf lg lo lp lq lu lv lw ly ma mc md me mg mn mo mp mt mu mv my nc nd ne ng no np nt nu nv nw ny ob of oh oj ok ol om on op or ou ov ow ox oy o. o, pa ph pi pl pp pu p. p, qu t. ra rd re rg rk rl rm rn ro rq rr rt rv ry r. r, sh st su s. s, td ta te to t. t, ua uc ud ue ug uo up uq ut uv uw uy va vb vc vd ve vg vo vv vy v. v, wa wx wd we wg wh wo w. w, xa xe xo y. y, ya yc yd ye yo";

const TEMPLATES = {
    xml: {
        label: 'XML (default)',
        fileFormatLoop: '\\t\\t<char id="@id" x="@x" y="@y" width="@w" height="@h" xoffset="@sx" yoffset="@sy" xadvance="@advanceX" page="0" /><!-- @letter -->\r',
        fileFormatLoopKerning: '\\t\\t<kerning first="@kernPairIdA"  second="@kernPairIdB"  amount="@kernPairAmount" />\\n',
        fileFormatOuter: '<font>\\n\\t<info face="@fileName" size="@advanceY" />\\n\\t<common lineHeight="@advanceY" scaleW="@texW" scaleH="@texH" pages="1" />\\n\\t<pages>\\n\\t\\t<page id="0" file="@fileName.png" />\\n\\t</pages>\\n\\t<chars count="@count">\\n@loop\\t</chars>\\n\\t<kernings count="@kernPairCount">\\n@kernLoop\\t</kernings>\\n</font>',
        ext: 'xml',
    },
    xmlShort: {
        label: 'XML (relative page file)',
        fileFormatLoop: '\\t\\t<char id="@id" x="@x" y="@y" width="@w" height="@h" xoffset="@sx" yoffset="@sy" xadvance="@advanceX" page="0" /><!-- @letter -->\r',
        fileFormatLoopKerning: '\\t\\t<kerning first="@kernPairIdA"  second="@kernPairIdB"  amount="@kernPairAmount" />\\n',
        fileFormatOuter: '<font>\\n\\t<info face="@fileShortName" size="@advanceY" />\\n\\t<common lineHeight="@advanceY" scaleW="@texW" scaleH="@texH" pages="1" />\\n\\t<pages>\\n\\t\\t<page id="0" file="@fileShortName.png" />\\n\\t</pages>\\n\\t<chars count="@count">\\n@loop\\t</chars>\\n\\t<kernings count="@kernPairCount">\\n@kernLoop\\t</kernings>\\n</font>',
        ext: 'xml',
    },
    fnt: {
        label: 'BMFont text (.fnt)',
        fileFormatLoop: 'char id=@id x=@x y=@y width=@w height=@h xoffset=@sx yoffset=@sy xadvance=@advanceX page=0 chnl=15\\n',
        fileFormatLoopKerning: 'kerning first=@kernPairIdA second=@kernPairIdB amount=@kernPairAmount\\n',
        fileFormatOuter: 'info face="@fileShortName" size=@advanceY\\ncommon lineHeight=@advanceY base=@advanceY scaleW=@texW scaleH=@texH pages=1\\npage id=0 file="@fileShortName.png"\\nchars count=@count\\n@loopkernings count=@kernPairCount\\n@kernLoop',
        ext: 'fnt',
    },
};

/** Default values, in the key order of the settings file. */
const DEFAULTS = {
    fileGenerate2x: false,
    kerningValue: 0,
    kerningBuildPairs: false,
    txtMonospace: false,
    kerningPairs_UTF8: DEFAULT_KERNING_PAIRS,
    texPowerOfTwo: false,
    kerningRays: 0,
    texPadding: 5,
    txtLineHeight: 260,
    texMaxSize: 2048,
    txtSpaceWidth: 20,
    texExtrudeSize: 0,
    fileName: '@fileOriginalName-export.xml',
    mergeBlobSize: 2,
    txtTabSizeSpaces: 8,
    message_UTF8: '0123M',
    txtChars_UTF8: '0123456789,.xMK',
    txtMonoChars_UTF8: '',
    txtMonoWidth: 0,
    fileFormatLoop: TEMPLATES.xml.fileFormatLoop,
    fileFormatLoopKerning: TEMPLATES.xml.fileFormatLoopKerning,
    fileFormatOuter: TEMPLATES.xml.fileFormatOuter,
};

const NUMBER_KEYS = ['kerningValue', 'kerningRays', 'texPadding', 'txtLineHeight', 'texMaxSize', 'txtSpaceWidth', 'texExtrudeSize', 'mergeBlobSize', 'txtTabSizeSpaces', 'txtMonoWidth'];
const BOOL_KEYS = ['fileGenerate2x', 'kerningBuildPairs', 'txtMonospace', 'texPowerOfTwo'];

function normalize(raw) {
    const out = { ...DEFAULTS, ...(raw || {}) };
    for (const k of NUMBER_KEYS) {
        const n = Number(out[k]);
        out[k] = Number.isFinite(n) ? Math.round(n) : DEFAULTS[k];
    }
    for (const k of BOOL_KEYS) {
        out[k] = out[k] === true || out[k] === 'true';
    }
    return out;
}

/** Reads a settings file: JSON, or an older .sbx (prefix + JSON). */
function parseSettings(text) {
    const trimmed = String(text).replace(/^\uFEFF/, '').trim();
    const idx = trimmed.indexOf('{');
    if (idx < 0) {
        throw new Error('Invalid settings file: no settings JSON found');
    }
    const head = trimmed.slice(0, idx);
    if (head && !head.includes('bitmapFontGenerator')) {
        throw new Error('This settings file is not for bitmap fonts: ' + head.slice(0, 80));
    }
    let data;
    try {
        data = JSON.parse(trimmed.slice(idx));
    } catch (err) {
        throw new Error('Invalid settings file: ' + err.message);
    }
    if (!data || typeof data !== 'object' || !Object.keys(DEFAULTS).some((k) => k in data)) {
        throw new Error('This file has no bitmap font settings.');
    }
    return normalize(data);
}

/** Settings file content: indented JSON. */
function serializeSettings(settings) {
    return JSON.stringify(normalize(settings), null, 4) + '\n';
}

/** Which preset template the settings match, or null when modified. */
function detectTemplate(settings) {
    for (const [key, t] of Object.entries(TEMPLATES)) {
        if (t.fileFormatLoop === settings.fileFormatLoop
            && t.fileFormatLoopKerning === settings.fileFormatLoopKerning
            && t.fileFormatOuter === settings.fileFormatOuter) {
            return key;
        }
    }
    return null;
}

module.exports = {
    DEFAULTS,
    TEMPLATES,
    NUMBER_KEYS,
    BOOL_KEYS,
    normalize,
    parseSettings,
    serializeSettings,
    detectTemplate,
};
