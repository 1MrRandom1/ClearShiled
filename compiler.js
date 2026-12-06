'use strict';
// ── COMPILE TESTER + BINARY HARDENING PIPELINE ───────────────────────────────
// Writes obfuscated C to a temp file, runs GCC, then optionally strips,
// packs with UPX, and applies IAT obfuscation / integrity checks.

const { execFile } = require('child_process');
const fs           = require('fs');
const os           = require('os');
const path         = require('path');

const { genIATStub }        = require('./modules/binary/iat_stub');
const { genIntegrityStub, substituteHash } = require('./modules/binary/integrity');
const { stripBinary }       = require('./modules/binary/strip');
const { packUPX }           = require('./modules/binary/upx');
const { genRuntimeAntiDebug } = require('./modules/antidebug');

const GCC_DIR = 'C:\\msys64\\mingw64\\bin';
const GCC     = GCC_DIR + '\\gcc.exe';

let _buildSeq = 0;

// GCC needs its own bin dir on PATH to find DLLs (libstdc++, libgcc, etc.)
const GCC_ENV = { ...process.env, PATH: GCC_DIR + ';' + (process.env.PATH || '') };

// Returns { ok: bool, errors: string, warnings: string, duration_ms: number }
function tryCompile(cSource) {
  return new Promise(resolve => {
    // Use C:\Temp as working dir — MSYS2 gcc handles Windows absolute paths reliably
    const tmpDir = 'C:\\Temp';
    try { fs.mkdirSync(tmpDir, { recursive: true }); } catch (_) {}
    const tmp = path.join(tmpDir, `obf_test_${Date.now()}_${++_buildSeq}.c`);
    const out = tmp.replace('.c', '.exe');
    fs.writeFileSync(tmp, cSource, 'utf-8');

    const start = Date.now();
    execFile(GCC, [
      tmp,
      '-o', out,
      '-Wall', '-Wno-unused-variable', '-Wno-unused-but-set-variable',
      '-std=c11',
      '-O0',       // no optimization — keep obfuscated structure intact
      '-lm',
    ], { timeout: 15000, env: GCC_ENV }, (err, stdout, stderr) => {
      const duration_ms = Date.now() - start;

      // Clean up temp files
      try { fs.unlinkSync(tmp); } catch (_) {}
      try { fs.unlinkSync(out); } catch (_) {}

      if (!err) {
        resolve({ ok: true, errors: '', warnings: stderr.trim(), duration_ms });
      } else {
        // Separate errors from warnings
        const lines   = stderr.split('\n');
        const errors  = lines.filter(l => l.includes(': error:')).join('\n');
        const warnings = lines.filter(l => l.includes(': warning:')).join('\n');
        resolve({ ok: false, errors: errors || stderr.trim(), warnings, duration_ms });
      }
    });
  });
}

// GCC compile helper — returns a Promise<{ ok, errors, warnings }>
function _compileToExe(srcText, outPath) {
  return new Promise(resolve => {
    const tmpDir = 'C:\\Temp';
    try { fs.mkdirSync(tmpDir, { recursive: true }); } catch (_) {}
    const srcFile = path.join(tmpDir, `obf_src_${Date.now()}_${++_buildSeq}.c`);
    fs.writeFileSync(srcFile, srcText, 'utf-8');
    execFile(GCC, [
      srcFile, '-o', outPath,
      '-Wno-unused-variable', '-Wno-unused-but-set-variable',
      '-std=c11', '-O0', '-lm',
    ], { timeout: 30000, env: GCC_ENV }, (err, _stdout, stderr) => {
      try { fs.unlinkSync(srcFile); } catch (_) {}
      if (!err) {
        resolve({ ok: true, errors: '', warnings: stderr.trim() });
      } else {
        const lines = stderr.split('\n');
        resolve({
          ok: false,
          errors:   lines.filter(l => l.includes(': error:')).join('\n') || stderr.trim(),
          warnings: lines.filter(l => l.includes(': warning:')).join('\n'),
        });
      }
    });
  });
}

// Compile to a real binary and return its bytes.
// opts.binary: { strip, upx, iat, integrity, adbg } — all optional booleans.
//   Binary hardening is ONLY applied when opts.binary is explicitly provided.
// Returns { ok, buffer: Buffer|null, errors, warnings, duration_ms, hardening }
async function buildBinary(cSource, basename, opts = {}) {
  const bin = opts.binary;   // undefined when not explicitly requested
  const tmpDir = 'C:\\Temp';
  try { fs.mkdirSync(tmpDir, { recursive: true }); } catch (_) {}
  const id  = `${Date.now()}_${++_buildSeq}`;
  const out = path.join(tmpDir, `obf_bin_${id}.exe`);

  const hardening = { stripped: false, upxPacked: false, upxSkipped: false, integrityActive: false };
  const start = Date.now();

  // --- Prepend binary-hardening source stubs (only when bin opts provided) ---
  let finalSrc = cSource;
  if (bin) {
    if (bin.adbg)      finalSrc = genRuntimeAntiDebug() + finalSrc;
    if (bin.integrity) finalSrc = genIntegrityStub({ integrity: true }) + finalSrc;
    if (bin.iat)       finalSrc = genIATStub(cSource, { iat: true }) + finalSrc;
  }

  // Pass 1: compile
  const r1 = await _compileToExe(finalSrc, out);
  if (!r1.ok) {
    return { ok: false, buffer: null, errors: r1.errors, warnings: r1.warnings,
             duration_ms: Date.now() - start, hardening };
  }

  if (bin) {
    // Integrity: two-pass compile — compute hash then recompile with it embedded
    if (bin.integrity) {
      try {
        const { fnv1aTextSection } = require('./modules/binary/integrity_hash');
        const hash = fnv1aTextSection(out);
        if (hash !== 0) {
          const srcWithHash = substituteHash(finalSrc, hash);
          const out2 = path.join(tmpDir, `obf_bin_${id}_v2.exe`);
          const r2 = await _compileToExe(srcWithHash, out2);
          if (r2.ok) {
            try { fs.unlinkSync(out); } catch (_) {}
            try { fs.renameSync(out2, out); } catch (_) {}
            hardening.integrityActive = true;
          }
        }
      } catch (_) { /* integrity_hash module not yet available — skip */ }
    }

    // Strip debug info (opt-in; pass bin.strip:true to enable)
    if (bin.strip) {
      const sr = await stripBinary(out);
      hardening.stripped = sr.ok;
    }

    // UPX packing (opt-in)
    if (bin.upx) {
      const up = await packUPX(out, { level: bin.upxLevel });
      hardening.upxPacked  = up.ok && !up.skipped;
      hardening.upxSkipped = up.skipped;
    }
  }

  // Read final binary
  let buffer = null;
  try { buffer = fs.readFileSync(out); } catch (_) {}
  try { fs.unlinkSync(out); } catch (_) {}

  return { ok: true, buffer, errors: '', warnings: r1.warnings,
           duration_ms: Date.now() - start, hardening };
}

function gccAvailable() {
  return fs.existsSync(GCC);
}

module.exports = { tryCompile, buildBinary, gccAvailable, GCC };
