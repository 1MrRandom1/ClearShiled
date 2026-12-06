'use strict';
// ── VARIABLE SPLITTING ───────────────────────────────────────────────────────
// Reference: Collberg, Thomborson, Low (1997)
//            "A Taxonomy of Obfuscating Transformations"
//
// Splits each integer variable into two variables whose XOR equals the original:
//   int x = 42;
//   →  int _a3f2b1c4 = 42 ^ KEY;   (KEY is random per-run)
//       int _d4e5f6a7 = KEY;
//
// Every use of x is replaced with (_a3f2b1c4 ^ _d4e5f6a7)
//
// What this defeats:
//   - Direct value tracing in decompiled output
//   - Static constant propagation (KEY is runtime-determined from seed)
//   - Data flow analysis (two independent variables instead of one)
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
      const a = rs(), b = rs();
      const key = rng() & 0xFFFF;
      const aVal = (v ^ key) >>> 0;
      splitMap.set(name, { a, b, key, originalVal: v });
      return `${type} ${a} = ${aVal}U; ${type} ${b} = ${key}U; /* split: ${name} */`;
    }
  );

  // Replace all subsequent uses of split variables with (a ^ b)
  splitMap.forEach(({ a, b }, name) => {
    const re = new RegExp(`\\b${name}\\b`, 'g');
    result = result.replace(re, `((${a}) ^ (${b}))`);
  });

  return { code: result, count: splitMap.size, splitMap };
}

module.exports = { splitVariables };
