'use strict';
const { execFile } = require('child_process');
const fs = require('fs');

const STRIP = 'C:\\msys64\\mingw64\\bin\\strip.exe';

function stripAvailable() {
  return fs.existsSync(STRIP);
}

// Strips all debug info and symbols from a PE executable in-place.
// Returns { ok, stderr }
function stripBinary(exePath) {
  return new Promise(resolve => {
    if (!stripAvailable()) {
      resolve({ ok: false, stderr: 'strip.exe not found at ' + STRIP });
      return;
    }
    execFile(STRIP, ['--strip-all', exePath], { timeout: 15000 }, (err, _stdout, stderr) => {
      resolve({ ok: !err, stderr: stderr || '' });
    });
  });
}

module.exports = { stripBinary, stripAvailable, STRIP };
