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

// Four junk function templates — varied enough that no single shape is obvious.
// All are marked __attribute__((used,noinline)) so optimisers cannot strip them.

function junkSimple(fn, p1, p2) {
  const OPS = ['+', '-', '^', '|', '&'];
  const op = OPS[rng() % OPS.length];
  const r = rs();
  return [
    `  volatile int ${r} = (${p1} ${op} ${p2});`,
    `  return ${r};`,
  ].join('\n');
}

function junkRotate(fn, p1, p2) {
  const tmp = rs(), n = rs(), r = rs();
  return [
    `  unsigned ${tmp} = (unsigned)(${p2});`,
    `  int ${n} = (${p1} & 31);`,
    `  volatile int ${r} = ${n} ? (int)((${tmp} << ${n}) | (${tmp} >> (32 - ${n}))) : (int)${tmp};`,
    `  return ${r};`,
  ].join('\n');
}

function junkArray(fn, p1, p2) {
  const arr = rs(), i = rs(), s = rs();
  return [
    `  volatile int ${arr}[8];`,
    `  int ${i};`,
    `  for (${i} = 0; ${i} < 8; ${i}++) ${arr}[${i}] = ${p1} + ${i} * ${p2};`,
    `  int ${s} = 0;`,
    `  for (${i} = 0; ${i} < 8; ${i}++) ${s} ^= ${arr}[${i}];`,
    `  return ${s} ^ ${p2};`,
  ].join('\n');
}

function junkGcd(fn, p1, p2) {
  const a = rs(), b = rs(), t = rs();
  return [
    `  int ${a} = (${p1} < 0 ? -(${p1}) : (${p1})) | 1;`,
    `  int ${b} = (${p2} < 0 ? -(${p2}) : (${p2})) | 1;`,
    `  while (${b}) { int ${t} = ${b}; ${b} = ${a} % ${b}; ${a} = ${t}; }`,
    `  return ${a};`,
  ].join('\n');
}

const JUNK_TEMPLATES = [junkSimple, junkRotate, junkArray, junkGcd];

// Generate N junk functions using varied templates
function genJunkFunctions(n = 4) {
  let code = '\n/* -- junk functions (never called) -- */\n';
  for (let i = 0; i < n; i++) {
    const fn = rs(), p1 = rs(), p2 = rs();
    const tmpl = JUNK_TEMPLATES[rng() % JUNK_TEMPLATES.length];
    const body = tmpl(fn, p1, p2);
    code += `#ifdef __GNUC__\nstatic __attribute__((used, noinline)) int ${fn}(int ${p1}, int ${p2}) {\n#else\nstatic int ${fn}(int ${p1}, int ${p2}) {\n#endif\n`;
    code += body + '\n}\n';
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
