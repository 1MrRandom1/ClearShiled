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

// Eight junk function templates — varied enough that no single shape is obvious.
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

// FNV-1a hash over a small volatile byte array
function junkHash(fn, p1, p2) {
  const arr = rs(), i = rs(), h = rs();
  const seed = (rng() >>> 0).toString(16).toUpperCase();
  const prime = '16777619U';
  return [
    `  volatile unsigned char ${arr}[4] = {(unsigned char)(${p1}),(unsigned char)(${p2}),(unsigned char)(${p1}^${p2}),(unsigned char)(${p1}+${p2})};`,
    `  unsigned int ${h} = 0x${seed}U;`,
    `  int ${i};`,
    `  for (${i} = 0; ${i} < 4; ${i}++) { ${h} ^= (unsigned int)${arr}[${i}]; ${h} *= ${prime}; }`,
    `  return (int)${h};`,
  ].join('\n');
}

// Bubble sort on small volatile array — looks like a real sorting routine
function junkSort(fn, p1, p2) {
  const arr = rs(), i = rs(), j = rs(), t = rs();
  const n = 4 + (rng() % 4);  // 4..7 elements
  return [
    `  volatile int ${arr}[${n}];`,
    `  int ${i}, ${j}, ${t};`,
    `  for (${i} = 0; ${i} < ${n}; ${i}++) ${arr}[${i}] = (${p1} * (${i}+1)) ^ (${p2} >> ${i});`,
    `  for (${i} = 0; ${i} < ${n}-1; ${i}++) for (${j} = 0; ${j} < ${n}-1-${i}; ${j}++)`,
    `    if (${arr}[${j}] > ${arr}[${j}+1]) { ${t} = ${arr}[${j}]; ${arr}[${j}] = ${arr}[${j}+1]; ${arr}[${j}+1] = ${t}; }`,
    `  return (int)(${arr}[0] ^ ${arr}[${n}-1]);`,
  ].join('\n');
}

// Bit-by-bit table-less CRC16
function junkCRC(fn, p1, p2) {
  const crc = rs(), i = rs(), b = rs();
  const poly = '0xA001U';
  return [
    `  unsigned int ${crc} = (unsigned int)(${p1} ^ ${p2});`,
    `  int ${i};`,
    `  for (${i} = 0; ${i} < 16; ${i}++) {`,
    `    int ${b} = ${crc} & 1;`,
    `    ${crc} >>= 1;`,
    `    if (${b}) ${crc} ^= ${poly};`,
    `  }`,
    `  return (int)${crc};`,
  ].join('\n');
}

// Bounded iterative Fibonacci (looks like an algorithm snippet)
function junkFib(fn, p1, p2) {
  const a = rs(), b = rs(), t = rs(), i = rs();
  const limit = 8 + (rng() % 8);  // 8..15 iterations
  return [
    `  int ${a} = (${p1} & 0xFF) | 1, ${b} = (${p2} & 0xFF) | 1, ${t};`,
    `  int ${i};`,
    `  for (${i} = 0; ${i} < ${limit}; ${i}++) { ${t} = ${a} + ${b}; ${a} = ${b}; ${b} = ${t}; }`,
    `  return ${b} ^ ${p1};`,
  ].join('\n');
}

const JUNK_TEMPLATES = [junkSimple, junkRotate, junkArray, junkGcd,
                        junkHash, junkSort, junkCRC, junkFib];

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
