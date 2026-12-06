'use strict';
// ClearShield 2.2 — Reverse-Engineering & Performance Benchmark
//
// Compiles the same C source three ways (original / 2.1 / 2.2) and measures:
//   RE metrics (objdump-based):
//     - Symbol count in .text (function boundaries)
//     - String literal visibility in .rodata
//     - Total instruction count
//     - Branch instruction count
//   Performance metrics (GCC-based):
//     - Compilation time (ms)
//     - Binary size (bytes)
//     - Obfuscation time (ms)
//
// All results are labelled with their measurement method:
//   "measured"   — directly read from tool output
//   "estimated"  — derived heuristic
//   "unavailable" — tool not found or failed
//
// Usage:
//   const { runBenchmark } = require('./modules/benchmark');
//   const report = await runBenchmark(src, { label: 'hello.c' });

const { execSync, spawnSync } = require('child_process');
const fs   = require('fs');
const path = require('path');
const os   = require('os');

const GCC = process.env.CS_GCC || 'C:\\msys64\\mingw64\\bin\\gcc.exe';

function gccAvailable() {
  try { execSync(`"${GCC}" --version`, { stdio: 'pipe' }); return true; }
  catch (_) { return false; }
}

function objdumpAvailable() {
  const od = GCC.replace('gcc.exe', 'objdump.exe');
  try { execSync(`"${od}" --version`, { stdio: 'pipe' }); return true; }
  catch (_) { return false; }
}

function writeTemp(src, suffix = '.c') {
  const tmp = path.join(os.tmpdir(), `cs_bench_${Date.now()}_${(Math.random()*0xFFFF|0).toString(16)}${suffix}`);
  fs.writeFileSync(tmp, src, 'utf8');
  return tmp;
}

function compileToBin(srcPath, outPath, extraFlags = '') {
  const t0 = Date.now();
  const r = spawnSync(
    GCC,
    [srcPath, '-O0', '-o', outPath].concat(extraFlags ? extraFlags.split(' ') : []),
    { encoding: 'utf8', timeout: 15000 }
  );
  const ms = Date.now() - t0;
  return { ok: r.status === 0, ms, stderr: r.stderr || '' };
}

function objdumpStats(binPath) {
  const od = GCC.replace('gcc.exe', 'objdump.exe');
  const result = { symbolCount: 0, instructionCount: 0, branchCount: 0, stringCount: 0 };
  try {
    // Symbol table: count functions in .text
    const syms = execSync(`"${od}" -t "${binPath}"`, { encoding: 'utf8', stdio: ['pipe','pipe','pipe'] });
    result.symbolCount = (syms.match(/\.text\b.*\bF\b/g) || []).length;

    // Disassembly: count instructions and branches
    const asm = execSync(`"${od}" -d "${binPath}"`, { encoding: 'utf8', stdio: ['pipe','pipe','pipe'] });
    const asmLines = asm.split('\n').filter(l => /^\s+[0-9a-f]+:/.test(l));
    result.instructionCount = asmLines.length;
    result.branchCount = asmLines.filter(l => /\b(jmp|je|jne|jl|jle|jg|jge|ja|jb|jae|jbe|jz|jnz|call)\b/i.test(l)).length;

    // String section: count non-null runs (approximate visible strings)
    const rdata = execSync(`"${od}" -s -j .rdata "${binPath}" 2>NUL || "${od}" -s -j .rodata "${binPath}" 2>NUL`, {
      encoding: 'utf8', stdio: ['pipe','pipe','pipe'], shell: true
    });
    result.stringCount = (rdata.match(/[a-zA-Z ]{4,}/g) || []).length;
  } catch (_) {}
  return result;
}

function binarySize(binPath) {
  try { return fs.statSync(binPath).size; }
  catch (_) { return 0; }
}

// Run obfuscation and return { code, obfTime }
function obfuscate21(src) {
  try {
    const { run } = require('../pipeline');
    const t0 = Date.now();
    const out = run(src, {}, 2);
    return { code: out.code, obfTime: Date.now() - t0 };
  } catch (e) { return { code: src, obfTime: 0, error: e.message }; }
}

function obfuscate22(src) {
  try {
    const { run } = require('../pipeline');
    const t0 = Date.now();
    const out = run(src, { cfgStrategy: 'auto', splitBlocks: true, mba_degree: 3 }, 2);
    return { code: out.code, obfTime: Date.now() - t0 };
  } catch (e) { return { code: src, obfTime: 0, error: e.message }; }
}

async function runBenchmark(src, { label = 'source' } = {}) {
  const hasGcc      = gccAvailable();
  const hasObjdump  = objdumpAvailable();
  const tmpDir      = os.tmpdir();

  const report = {
    label,
    timestamp: new Date().toISOString(),
    toolsAvailable: { gcc: hasGcc, objdump: hasObjdump },
    variants: {},
  };

  const variants = [
    { name: 'original', src },
    { name: 'clearshield_21', src: null, obfFn: obfuscate21 },
    { name: 'clearshield_22', src: null, obfFn: obfuscate22 },
  ];

  for (const v of variants) {
    const entry = { name: v.name };
    let finalSrc = v.src || src;
    entry.obfTime = 0;

    if (v.obfFn) {
      const { code, obfTime, error } = v.obfFn(src);
      finalSrc = code;
      entry.obfTime = obfTime;
      if (error) entry.obfError = error;
      entry.obfSourceSize = finalSrc.length;
    } else {
      entry.obfSourceSize = src.length;
    }

    if (!hasGcc) {
      entry.compile = { status: 'unavailable', reason: 'GCC not found at ' + GCC };
      entry.re = { status: 'unavailable' };
      entry.perf = { status: 'unavailable' };
    } else {
      const srcTmp = writeTemp(finalSrc);
      const binTmp = srcTmp.replace('.c', '.exe');
      const compile = compileToBin(srcTmp, binTmp);
      entry.compile = {
        ok: compile.ok,
        ms: compile.ms,
        status: 'measured',
        errors: compile.ok ? undefined : compile.stderr.slice(0, 300),
      };

      if (compile.ok) {
        entry.perf = {
          binarySize: binarySize(binTmp),
          compilationMs: compile.ms,
          obfuscationMs: entry.obfTime,
          status: 'measured',
        };

        if (hasObjdump) {
          const od = objdumpStats(binTmp);
          entry.re = { ...od, status: 'measured' };
        } else {
          entry.re = { status: 'unavailable', reason: 'objdump not found' };
        }
      } else {
        entry.re   = { status: 'unavailable', reason: 'compile failed' };
        entry.perf = { status: 'unavailable', reason: 'compile failed' };
      }

      // Cleanup temps
      try { fs.unlinkSync(srcTmp); } catch (_) {}
      try { fs.unlinkSync(binTmp); } catch (_) {}
    }

    report.variants[v.name] = entry;
  }

  // Build comparison summary (only for measured results)
  const orig = report.variants.original;
  const v21  = report.variants.clearshield_21;
  const v22  = report.variants.clearshield_22;
  if (orig.re && orig.re.status === 'measured' &&
      v21.re  && v21.re.status  === 'measured' &&
      v22.re  && v22.re.status  === 'measured') {
    report.comparison = {
      status: 'measured',
      instructionOverhead21: pct(v21.re.instructionCount, orig.re.instructionCount),
      instructionOverhead22: pct(v22.re.instructionCount, orig.re.instructionCount),
      branchOverhead21: pct(v21.re.branchCount, orig.re.branchCount),
      branchOverhead22: pct(v22.re.branchCount, orig.re.branchCount),
      sizeOverhead21:   pct(v21.perf.binarySize, orig.perf.binarySize),
      sizeOverhead22:   pct(v22.perf.binarySize, orig.perf.binarySize),
      stringsHidden21: orig.re.stringCount - v21.re.stringCount,
      stringsHidden22: orig.re.stringCount - v22.re.stringCount,
    };
  } else {
    report.comparison = { status: 'unavailable', reason: 'one or more compile steps failed' };
  }

  return report;
}

function pct(a, b) {
  if (!b) return null;
  return Math.round((a / b - 1) * 100);
}

function reportToHtml(report) {
  const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const fmtRe = (re) => {
    if (!re || re.status !== 'measured') return `<em>${esc(re ? re.reason || re.status : 'N/A')}</em>`;
    return `<table class="re-tbl">
      <tr><td>Instructions</td><td>${esc(re.instructionCount)}</td></tr>
      <tr><td>Branches</td><td>${esc(re.branchCount)}</td></tr>
      <tr><td>Visible strings</td><td>${esc(re.stringCount)}</td></tr>
      <tr><td>Symbols (.text)</td><td>${esc(re.symbolCount)}</td></tr>
    </table>`;
  };
  const fmtPerf = (p) => {
    if (!p || p.status !== 'measured') return `<em>${esc(p ? p.reason || p.status : 'N/A')}</em>`;
    return `<table class="re-tbl">
      <tr><td>Binary size</td><td>${esc(p.binarySize)} bytes</td></tr>
      <tr><td>Compile time</td><td>${esc(p.compilationMs)} ms</td></tr>
      <tr><td>Obfuscation time</td><td>${esc(p.obfuscationMs)} ms</td></tr>
    </table>`;
  };
  const cmp = report.comparison;
  const cmpHtml = cmp && cmp.status === 'measured' ? `
    <h2>Comparison</h2>
    <table class="cmp-tbl">
      <tr><th>Metric</th><th>2.1 vs Original</th><th>2.2 vs Original</th></tr>
      <tr><td>Instruction overhead</td><td>${esc(cmp.instructionOverhead21)}%</td><td>${esc(cmp.instructionOverhead22)}%</td></tr>
      <tr><td>Branch overhead</td><td>${esc(cmp.branchOverhead21)}%</td><td>${esc(cmp.branchOverhead22)}%</td></tr>
      <tr><td>Binary size overhead</td><td>${esc(cmp.sizeOverhead21)}%</td><td>${esc(cmp.sizeOverhead22)}%</td></tr>
      <tr><td>Strings hidden</td><td>${esc(cmp.stringsHidden21)}</td><td>${esc(cmp.stringsHidden22)}</td></tr>
    </table>` : `<p><em>Comparison: ${esc(cmp ? cmp.reason || cmp.status : 'N/A')}</em></p>`;

  const rows = Object.values(report.variants).map(v => `
    <section>
      <h2>${esc(v.name)}</h2>
      <h3>Reverse-Engineering Metrics</h3>${fmtRe(v.re)}
      <h3>Performance Metrics</h3>${fmtPerf(v.perf)}
    </section>`).join('');

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>ClearShield 2.2 Benchmark — ${esc(report.label)}</title>
<style>
  body{font:14px/1.6 system-ui,sans-serif;background:#f5f7fb;color:#263248;padding:20px}
  h1{color:#4a62dc}h2{margin-top:20px;color:#3e495d}h3{font-size:12px;color:#778398;margin:10px 0 4px}
  table{border-collapse:collapse;margin:6px 0}td,th{border:1px solid #dde2ed;padding:6px 10px;font-size:12px}
  th{background:#f0f3ff;color:#4a62dc}section{background:#fff;border:1px solid #e7eaf0;border-radius:8px;padding:14px;margin:12px 0}
  .re-tbl td:first-child{color:#778398}.cmp-tbl td:first-child{font-weight:600}
</style>
</head><body>
<h1>ClearShield 2.2 Benchmark</h1>
<p><b>Label:</b> ${esc(report.label)} &nbsp; <b>Generated:</b> ${esc(report.timestamp)}</p>
<p><b>Tools:</b> GCC ${report.toolsAvailable.gcc ? '✓' : '✗'}, objdump ${report.toolsAvailable.objdump ? '✓' : '✗'}</p>
${rows}
${cmpHtml}
<p style="margin-top:20px;font-size:10px;color:#9aa3b1">
  All RE results are measured via objdump on GCC -O0 output.
  "Measured" means read directly from tool output. "Unavailable" means the tool was not found or the compilation failed.
  Results are not a security guarantee.
</p>
</body></html>`;
}

module.exports = { runBenchmark, reportToHtml };
