'use strict';
const { execFile } = require('child_process');
const fs = require('fs');

// Common UPX install paths on Windows
const UPX_CANDIDATES = [
  'C:\\Program Files\\UPX\\upx.exe',
  'C:\\tools\\upx\\upx.exe',
  'C:\\upx\\upx.exe',
  'upx.exe',   // on PATH
];

function findUPX() {
  for (const p of UPX_CANDIDATES) {
    try { if (fs.existsSync(p)) return p; } catch (_) {}
  }
  return null;
}

function upxAvailable() {
  return findUPX() !== null;
}

// Pack a PE executable with UPX. Returns { ok, skipped, stdout, stderr }.
// skipped=true when UPX is not installed.
function packUPX(exePath, opts = {}) {
  const upx = findUPX();
  if (!upx) {
    return Promise.resolve({ ok: true, skipped: true, stdout: '', stderr: 'UPX not found — packing skipped' });
  }

  const level = opts.level || '--best';
  return new Promise(resolve => {
    // --force: allow packing even if UPX version mismatch
    execFile(upx, [level, '--force', exePath], { timeout: 90000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, skipped: false, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

// Test whether a PE is already packed by UPX.
function isUPXPacked(exePath) {
  const upx = findUPX();
  if (!upx) return Promise.resolve(false);
  return new Promise(resolve => {
    execFile(upx, ['-t', exePath], { timeout: 15000 }, (err, stdout) => {
      // UPX exits 0 and prints "OK" for valid packed binaries
      resolve(!err && stdout && stdout.includes('[OK]'));
    });
  });
}

module.exports = { packUPX, upxAvailable, isUPXPacked };
