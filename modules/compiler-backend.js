'use strict';
// ClearShield 2.2 — Compiler Backend Interface
//
// Provides a clean abstraction over the C compiler backend.
// Currently only the GCC backend is implemented and tested.
//
// LLVM integration requirements (not yet available):
//   1. Install LLVM ≥14 with clang, opt, llc, llvm-dis in PATH or configurable path.
//   2. clang for compilation: clang source.c -O0 -emit-llvm -o source.bc
//   3. opt for IR-level transforms: opt -O0 -mem2reg -S source.bc -o source.opt.ll
//   4. llc for final codegen: llc source.opt.ll -o source.s; clang source.s -o binary
//   5. LLVM IR gives access to: loop-rotate, inlining, alias analysis, metadata.
//   6. Known blocker: llvm/clang were searched during 2.1 development and were not
//      found on this system. Source-level obfuscation is used instead.
//
// To add a new backend:
//   1. Add an entry in BACKENDS with keys: compile, canCompile, name, version.
//   2. compile(src, outPath, flags) must return { ok, ms, stderr }.
//   3. Register it in getBackend().

const { execSync, spawnSync } = require('child_process');

const GCC_PATH = process.env.CS_GCC || 'C:\\msys64\\mingw64\\bin\\gcc.exe';

const BACKENDS = {
  gcc: {
    name: 'GCC',
    canCompile() {
      try { execSync(`"${GCC_PATH}" --version`, { stdio: 'pipe' }); return true; }
      catch (_) { return false; }
    },
    version() {
      try {
        const v = execSync(`"${GCC_PATH}" --version`, { encoding: 'utf8', stdio: 'pipe' });
        return (v.match(/\d+\.\d+\.\d+/) || ['unknown'])[0];
      } catch (_) { return 'unknown'; }
    },
    compile(srcPath, outPath, flags = ['-O0']) {
      const t0 = Date.now();
      const r = spawnSync(GCC_PATH, [srcPath, ...flags, '-o', outPath],
        { encoding: 'utf8', timeout: 15000 });
      return { ok: r.status === 0, ms: Date.now() - t0, stderr: r.stderr || '' };
    },
  },

  llvm: {
    name: 'LLVM/clang',
    canCompile() {
      // LLVM was not found on this system during 2.1 investigation.
      // This entry documents the intended integration point.
      try { execSync('clang --version', { stdio: 'pipe' }); return true; }
      catch (_) { return false; }
    },
    version() {
      try {
        const v = execSync('clang --version', { encoding: 'utf8', stdio: 'pipe' });
        return (v.match(/\d+\.\d+\.\d+/) || ['unknown'])[0];
      } catch (_) { return 'not installed'; }
    },
    compile(srcPath, outPath, flags = ['-O0']) {
      if (!this.canCompile()) {
        return { ok: false, ms: 0, stderr: 'LLVM/clang not installed on this system.' };
      }
      const t0 = Date.now();
      const r = spawnSync('clang', [srcPath, ...flags, '-o', outPath],
        { encoding: 'utf8', timeout: 15000 });
      return { ok: r.status === 0, ms: Date.now() - t0, stderr: r.stderr || '' };
    },
  },
};

function getBackend(name = 'gcc') {
  return BACKENDS[name] || BACKENDS.gcc;
}

function listBackends() {
  return Object.entries(BACKENDS).map(([id, b]) => ({
    id,
    name: b.name,
    available: b.canCompile(),
    version: b.version(),
  }));
}

module.exports = { getBackend, listBackends, BACKENDS };
