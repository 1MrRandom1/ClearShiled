'use strict';
// Redirect to AST-based MBA2 implementation (Phase 3).
// The original regex-based implementation is preserved below the redirect
// for reference but is no longer active.
module.exports = require('./mba2/index');

// ── ORIGINAL REGEX-BASED IMPLEMENTATION (reference only) ─────────────────────
// ── MIXED BOOLEAN ARITHMETIC (MBA) TRANSFORMS ────────────────────────────────
// Reference: Zhou, Main, Gu, Johnson (2007)
//            "Information Hiding in Software with Mixed Boolean-Arithmetic
//             Transforms"
//
// MBA identities (all correct over Z/2^n integer arithmetic):
//   x + y  ≡  (x ^ y) + (x & y) * 2
//   x - y  ≡  (x ^ ~y) + (x | ~y) * 2 + 1
//   x | y  ≡  (x ^ y) + (x & y)
//   x ^ y  ≡  (x + y) - (x & y) * 2
//   x & y  ≡  (x + y) - (x | y)
//
// degree=1  → one substitution pass (fast, low strength)
// degree=2  → apply MBA to the MBA output (medium, resists simple tools)
// degree=3+ → chain N times (slow, defeats Syntia at degree 4+)
//
// What this defeats:
//   degree 1-2: manual review, simple decompiler output
//   degree 3+:  Syntia MBA simplifier, SSPAM tool
//   degree 6+:  neural-net-based simplifiers (Schloegel et al. 2021)
// ────────────────────────────────────────────────────────────────────────────

// Single MBA substitution for one operator
function mbaSub(op, a, b) {
  switch (op) {
    case '+': return `((${a}) ^ (${b})) + ((${a}) & (${b})) * 2`;
    case '-': return `((${a}) ^ (~(${b}))) + ((${a}) & (~(${b}))) * 2 + 1`;
    case '|': return `((${a}) ^ (${b})) + ((${a}) & (${b}))`;
    case '^': return `((${a}) + (${b})) - ((${a}) & (${b})) * 2`;
    case '&': return `((${a}) + (${b}) - ((${a}) | (${b})))`;
    default:  return `(${a} ${op} ${b})`;
  }
}

// Apply one pass of MBA substitution to a line
function mbaPass(line) {
  let result = line;
  // Pattern: (var op var)
  result = result.replace(
    /\(([a-zA-Z_]\w*)\s*([\+\-\|\^\&])\s*([a-zA-Z_]\w*)\)/g,
    (_, a, op, b) => ['+', '-', '|', '^', '&'].includes(op) ? '(' + mbaSub(op, a, b) + ')' : _
  );
  // Pattern: number op var (not followed by ~ before var, e.g. not "1 + ~v")
  result = result.replace(
    /\b(\d+)\s*([\+\-\|\^\&])\s*(?!~)([a-zA-Z_]\w*)\b/g,
    (_, a, op, b) => ['+', '-', '|', '^', '&'].includes(op) ? '(' + mbaSub(op, a, b) + ')' : _
  );
  // Pattern: var op number — skip when var is preceded by ~ (e.g. ~v + 1)
  // The negative lookbehind (?<!~) prevents transforming "~v + 1" as "v + 1".
  result = result.replace(
    /(?<!~)\b([a-zA-Z_]\w*)\s*([\+\-\|\^\&])\s*(\d+)\b/g,
    (_, a, op, b) => ['+', '-', '|', '^', '&'].includes(op) ? '(' + mbaSub(op, a, b) + ')' : _
  );
  return result;
}

// Apply MBA to all lines, chained 'degree' times
// degree=1 → Syntia can simplify
// degree=3 → most tools fail
// degree=6 → defeats neural-net simplifiers (but code size grows fast)
function applyMBA(src, degree = 1) {
  let opsCount = 0;
  const lines = src.split('\n').map(line => {
    if (line.trim().startsWith('#')) return line; // skip preprocessor
    let transformed = line;
    for (let d = 0; d < degree; d++) {
      const prev = transformed;
      transformed = mbaPass(transformed);
      if (d === 0 && transformed !== prev) opsCount++;
    }
    return transformed;
  });
  return { result: lines.join('\n'), opsCount };
}

// module.exports removed — redirect at top of file is active
