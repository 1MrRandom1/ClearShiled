'use strict';
// ── JUNK CODE INJECTION ──────────────────────────────────────────────────────
// Two techniques:
//
// 1. JUNK FUNCTIONS — dead functions never called, pollute the symbol table
//    and increase analysis surface area.
//
// 2. BOGUS PARAMETERS — add a volatile dummy parameter to every user function.
//    Changes the function signature and calling convention analysis.
//    marked volatile so the compiler can't optimize it away.
//
// What this defeats:
//   - Clean symbol table analysis
//   - Function signature matching
//   - Automated function purpose identification
//
// What this does NOT defeat:
//   - Dynamic analysis (dead functions are never executed)
//   - Compiler optimization (dead functions may be stripped at -O2+)
//   - Use __attribute__((used)) to force them to stay in binary
// ────────────────────────────────────────────────────────────────────────────

const { rs, rng } = require('./utils');

const OPS = ['+', '-', '^', '|', '&', '*'];

// Generate N junk functions that do random arithmetic
function genJunkFunctions(n = 4) {
  let code = '\n/* -- junk functions (never called) -- */\n';
  for (let i = 0; i < n; i++) {
    const fn = rs(), p1 = rs(), p2 = rs(), r = rs();
    const op = OPS[rng() % OPS.length];
    code += `#ifdef __GNUC__\nstatic __attribute__((used, noinline)) int ${fn}(int ${p1}, int ${p2}) {\n#else\nstatic int ${fn}(int ${p1}, int ${p2}) {\n#endif\n`;
    code += `  volatile int ${r} = (${p1} ${op} ${p2});\n`;
    code += `  return ${r};\n}\n`;
  }
  return code;
}

// Add a volatile dummy parameter to user functions (not main)
function injectBogusParams(src) {
  let count = 0;
  const result = src.replace(
    /\b(int|void|char|long|unsigned)\s+([a-zA-Z_]\w*)\s*\(([^)]+)\)\s*\{/g,
    (m, ret, name, params) => {
      if (name === 'main') return m;
      count++;
      return `${ret} ${name}(${params}, volatile int ${rs()}) {`;
    }
  );
  return { result, count };
}

module.exports = { genJunkFunctions, injectBogusParams };
