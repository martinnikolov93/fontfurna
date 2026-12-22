'use strict';

/**
 * electron-builder afterPack hook: removes Chromium files the app does not use, so the
 * portable exe is smaller and unpacks faster.
 * dxcompiler.dll / dxil.dll are the shader compiler for WebGPU (D3D12); the PixiJS 6
 * preview renders with WebGL (ANGLE + d3dcompiler_47.dll), which stays.
 */

const fs = require('fs');
const path = require('path');

const UNUSED = ['dxcompiler.dll', 'dxil.dll'];

exports.default = async function afterPack(context) {
    for (const name of UNUSED) {
        const file = path.join(context.appOutDir, name);
        if (fs.existsSync(file)) {
            fs.rmSync(file);
            console.log(`  • removed ${name} (not used by the app)`);
        }
    }
};
