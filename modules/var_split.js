'use strict';
// ── VARIABLE SPLITTING ───────────────────────────────────────────────────────
// Reference: Collberg, Thomborson, Low (1997)
//            "A Taxonomy of Obfuscating Transformations"
//
// Splits each integer variable into THREE variables whose XOR equals the original:
//   int x = 42;
//   →  int _a = 42 ^ K1 ^ K2;   (K1, K2 random per-run)
//       int _b = K1;
//       int _c = K2;
//
// Every use of x is replaced with (_a ^ _b ^ _c)
//
// What this defeats:
//   - Direct value tracing in decompiled output
//   - Static constant propagation (K1, K2 are runtime-determined from seed)
//   - Data flow analysis (three independent variables instead of one)
//   - 3-share is harder to collapse than 2-share: decompiler must eliminate
//     all three XOR inputs simultaneously
//
// Limitation: only handles simple int/long/unsigned declarations with
//             integer literal initializers (e.g. int x = 5;)
//             Complex expressions (int x = foo();) are not split.
// ────────────────────────────────────────────────────────────────────────────

const { rs, rng } = require('./utils');

// Compound-assignment and increment/decrement operators that require a valid lvalue.
// If a variable appears in any of these forms we cannot replace it with (a ^ b).
const COMPOUND_ASSIGN_RE = /\b([a-zA-Z_]\w*)\s*(\+\+|--|(?:\+=|-=|\*=|\/=|>>=|<<=|&=|\|=|\^=|%=))/g;
const PRE_INCR_RE = /(\+\+|--)\s*([a-zA-Z_]\w*)/g;
// Simple assignment lvalue: `name = expr` (not `==`, `!=`, `<=`, `>=`).
// A split variable used here would emit `(a ^ b) = expr` which is invalid C.
const SIMPLE_ASSIGN_LV_RE = /\b([a-zA-Z_]\w*)\s*=(?![=>])/g;

function lvalueNames(src) {
  const names = new Set();
  for (const m of src.matchAll(COMPOUND_ASSIGN_RE))   names.add(m[1]);
  for (const m of src.matchAll(PRE_INCR_RE))           names.add(m[2]);
  for (const m of src.matchAll(SIMPLE_ASSIGN_LV_RE))   names.add(m[1]);
  return names;
}

function splitVariables(funcBody) {
  let result = funcBody;
  const splitMap = new Map();

  // Variables that appear as lvalues in compound assignments/increments cannot be
  // split: replacing them with (a ^ b) produces an invalid lvalue and a compile error.
  const lvalues = lvalueNames(funcBody);

  // Find: int/long/unsigned name = literal;
  // Skip: static variables (they may be inside compound statement expressions,
  //        loop counters, or XOR-string internals — splitting breaks them)
  result = result.replace(
    /\b(int|long|unsigned|short)\s+([a-zA-Z_]\w*)\s*=\s*(-?\d+)\s*;/g,
    (m, type, name, val, offset) => {
      // Skip if 'static' or 'volatile' or 'const' precedes this declaration on the same line
      const lineStart = result.lastIndexOf('\n', offset) + 1;
      const prefix = result.slice(lineStart, offset);
      if (/\b(static|volatile|const)\b/.test(prefix)) return m;
      // Skip for-loop init declarations (preceded by 'for (')
      if (/for\s*\(\s*$/.test(prefix)) return m;
      // Skip variables used as lvalues in compound assignments or ++/--
      if (lvalues.has(name)) return m;

      const v = parseInt(val);
      const a = rs(), b = rs(), c = rs();
      const K1 = rng() & 0xFFFF;
      const K2 = rng() & 0xFFFF;
      const aVal = (v ^ K1 ^ K2) >>> 0;
      splitMap.set(name, { a, b, c });
      return `${type} ${a} = ${aVal}U; ${type} ${b} = ${K1}U; ${type} ${c} = ${K2}U; /* split: ${name} */`;
    }
  );

  // Replace all subsequent uses of split variables with (a ^ b ^ c)
  splitMap.forEach(({ a, b, c }, name) => {
    const re = new RegExp(`\\b${name}\\b`, 'g');
    result = result.replace(re, `((${a}) ^ (${b}) ^ (${c}))`);
  });

  return { code: result, count: splitMap.size, splitMap };
}

module.exports = { splitVariables };
