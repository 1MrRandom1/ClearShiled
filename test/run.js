'use strict';
// ClearShield 2.0 — 15-fixture differential test suite.
// For each fixture:
//   1. Compile original → orig.exe, run with each input vector
//   2. Obfuscate source, compile protected → prot.exe, run same vectors
//   3. Compare stdout + exit code — any difference = FAIL
//
// Usage:
//   node test/run.js              (level 3, all options on)
//   node test/run.js --level 2    (level 2)
//   node test/run.js --fixture hello.c   (single fixture)
//   CI: exits 0 on all pass, 1 on any failure

const fs           = require('fs');
const path         = require('path');
const { execFile } = require('child_process');

const ROOT    = path.join(__dirname, '..');
const FIXDIR  = path.join(__dirname, 'fixtures');
const VECDIR  = path.join(__dirname, 'vectors');
// Cross-platform GCC / temp-dir detection.
// Priority: GCC env var → system gcc (Linux/macOS) → MinGW on Windows.
const IS_WIN = process.platform === 'win32';
const TMPDIR = (() => {
  if (IS_WIN) return 'C:\\Temp';
  const os = require('os');
  return os.tmpdir();
})();
const GCC = (() => {
  if (process.env.GCC) return process.env.GCC;
  if (!IS_WIN) {
    // Try to resolve 'gcc' from PATH
    const { execSync } = require('child_process');
    try { return execSync('which gcc', { encoding: 'utf8' }).trim(); } catch (_) {}
    try { return execSync('which cc',  { encoding: 'utf8' }).trim(); } catch (_) {}
  }
  return 'C:\\msys64\\mingw64\\bin\\gcc.exe'; // Windows fallback
})();
const GCC_ENV = IS_WIN
  ? { ...process.env, PATH: 'C:\\msys64\\mingw64\\bin;' + (process.env.PATH || '') }
  : process.env;

const { run: obfuscate } = require(path.join(ROOT, 'pipeline'));

// Parse CLI args
const args    = process.argv.slice(2);
const level   = (() => { const i = args.indexOf('--level'); return i >= 0 ? parseInt(args[i+1], 10) : 3; })();
const only    = (() => { const i = args.indexOf('--fixture'); return i >= 0 ? args[i+1] : null; })();
const verbose = args.includes('--verbose') || args.includes('-v');

let _seq = 0;
function tmpFile(ext) {
  // On Linux/macOS executables have no extension; use '' instead of '.exe'
  const resolved = (ext === '.exe' && !IS_WIN) ? '' : ext;
  return path.join(TMPDIR, `cs2_test_${Date.now()}_${++_seq}${resolved}`);
}

// Compile a C source string to an exe. Returns { ok, path, errors }.
function compile(src) {
  return new Promise(resolve => {
    const cFile  = tmpFile('.c');
    const exeFile = tmpFile('.exe');
    fs.writeFileSync(cFile, src, 'utf8');
    execFile(GCC, [cFile, '-o', exeFile, '-std=c11', '-O0', '-lm',
                   '-Wno-unused-variable', '-Wno-unused-but-set-variable',
                   '-Wno-shift-count-overflow'],
      { timeout: 30000, env: GCC_ENV },
      (err, _stdout, stderr) => {
        try { fs.unlinkSync(cFile); } catch (_) {}
        if (err) {
          try { fs.unlinkSync(exeFile); } catch (_) {}
          const lines = stderr.split('\n');
          resolve({ ok: false, path: null,
            errors: lines.filter(l => l.includes(': error:')).join('\n') || stderr.trim() });
        } else {
          resolve({ ok: true, path: exeFile, errors: '' });
        }
      });
  });
}

// Run an exe with given args, capture stdout + exit code.
function runExe(exePath, argv) {
  return new Promise(resolve => {
    execFile(exePath, argv || [], { timeout: 10000 },
      (err, stdout, _stderr) => {
        resolve({
          stdout: stdout || '',
          exitCode: err ? (err.code || 1) : 0,
        });
      });
  });
}

// Load input vectors for a fixture.
function loadVectors(fixtureName) {
  const base = fixtureName.replace(/\.c$/, '');
  const vecPath = path.join(VECDIR, base + '.json');
  if (!fs.existsSync(vecPath)) return { args: [[]] };
  try { return JSON.parse(fs.readFileSync(vecPath, 'utf8')); }
  catch (_) { return { args: [[]] }; }
}

// Run one fixture. Returns { name, status, detail }.
async function runFixture(fixtureName) {
  const srcPath = path.join(FIXDIR, fixtureName);
  const src     = fs.readFileSync(srcPath, 'utf8');
  const vectors = loadVectors(fixtureName);

  // 1. Compile original
  const origR = await compile(src);
  if (!origR.ok) {
    return { name: fixtureName, status: 'ORIG_COMPILE_FAIL', detail: origR.errors };
  }

  // 2. Obfuscate
  let obfResult;
  try {
    obfResult = obfuscate(src, {}, level);
  } catch (e) {
    try { fs.unlinkSync(origR.path); } catch (_) {}
    return { name: fixtureName, status: 'OBF_FAIL', detail: e.message };
  }

  // 3. Compile obfuscated
  const obfR = await compile(obfResult.code);
  if (!obfR.ok) {
    try { fs.unlinkSync(origR.path); } catch (_) {}
    return { name: fixtureName, status: 'OBF_COMPILE_FAIL', detail: obfR.errors.slice(0, 300) };
  }

  // 4. Run all input vectors and compare
  for (const argv of vectors.args) {
    const origOut = await runExe(origR.path, argv);
    const obfOut  = await runExe(obfR.path,  argv);
    if (origOut.stdout !== obfOut.stdout || origOut.exitCode !== obfOut.exitCode) {
      try { fs.unlinkSync(origR.path); } catch (_) {}
      try { fs.unlinkSync(obfR.path);  } catch (_) {}
      return {
        name: fixtureName, status: 'SEMANTIC_FAIL',
        detail: `args=${JSON.stringify(argv)}\norig stdout: ${JSON.stringify(origOut.stdout)}\nobf  stdout: ${JSON.stringify(obfOut.stdout)}`,
      };
    }
  }

  try { fs.unlinkSync(origR.path); } catch (_) {}
  try { fs.unlinkSync(obfR.path);  } catch (_) {}

  const stats = obfResult.stats;
  return {
    name: fixtureName, status: 'PASS',
    detail: `blocks=${stats.blocks} strings=${stats.strings} mbaOps=${stats.mbaOps} strength=${obfResult.strength}`,
  };
}

async function main() {
  try { fs.mkdirSync(TMPDIR, { recursive: true }); } catch (_) {}

  // Collect fixtures
  let fixtures = fs.readdirSync(FIXDIR).filter(f => f.endsWith('.c')).sort();
  if (only) {
    fixtures = fixtures.filter(f => f === only || f === only + '.c');
    if (fixtures.length === 0) { console.error('No fixture:', only); process.exit(1); }
  }

  console.log(`ClearShield 2.0 — ${fixtures.length} fixtures, level ${level}\n`);

  let pass = 0, fail = 0;
  const results = [];

  for (const f of fixtures) {
    const r = await runFixture(f);
    results.push(r);
    const mark = r.status === 'PASS' ? 'PASS' : 'FAIL';
    if (r.status === 'PASS') {
      pass++;
      console.log(`  ${mark} ${r.name.padEnd(22)} ${r.detail}`);
    } else {
      fail++;
      console.log(`  ${mark} ${r.name.padEnd(22)} [${r.status}]`);
      if (verbose || r.detail) console.log(`       ${r.detail.split('\n').join('\n       ')}`);
    }
  }

  console.log(`\n${pass}/${fixtures.length} passed`);
  if (fail > 0) process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
