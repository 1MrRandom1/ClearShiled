'use strict';
// ── OPAQUE PREDICATES ────────────────────────────────────────────────────────
// Reference: Collberg, Thomborson, Low (1997) §3.4
//
// An opaque predicate is a Boolean expression whose value is known at
// construction time but appears non-trivial to a static analyzer.
//
// Always-TRUE predicates (PT) — single volatile variable:
//   (v | ~v) == -1          bitwise identity
//   (v + ~v + 1) == 0       two's complement
//   (v ^ v) == 0            self-XOR
//   (v | ~v) != 0           bitwise identity non-zero form
//   ((v*(v+1)) & 1) == 0    n*(n+1) always even
//   (v | 1u) != 0u          odd/nonzero guarantee
//   ((v - v) unsigned) == 0 self-subtraction
//   ((v^(v+1)) & ~(v^(v+1))) == 0   AND with own complement
//
// Always-TRUE predicates — two volatile variables:
//   (a & (a | b)) == a      absorption law
//   (a | b) >= (a & b)      OR dominates AND for unsigned
//   (a + b) == (b + a)      commutative addition
//
// Always-FALSE predicates (PF):
//   (v & ~v) != 0           always zero
//   (v ^ v) != 0            always zero
//   (v - v) != 0            always zero
//   (v & 0u) != 0           mask with 0
//   (v * 0u) != 0u          product with 0
//   ((v & ~v) > (v | ~v))   0 > 0xFFFFFFFF unsigned — impossible
//
// volatile prevents the compiler from constant-folding these away.
// ────────────────────────────────────────────────────────────────────────────

const { rs, rng } = require('./utils');

function mkVol() {
  const v   = rs();
  const val = ((rng() | 1) >>> 0).toString(16).toUpperCase();
  return { decl: `volatile unsigned ${v} = 0x${val}U;`, v };
}

// ── Single-variable TRUE predicates ─────────────────────────────────────────
const TRUE_PREDS = [
  v => `(${v} | ~${v}) == (unsigned)-1`,
  v => `(${v} + ~${v} + 1) == 0`,
  v => `(${v} ^ ${v}) == 0`,
  v => `(${v} | ~${v}) != 0`,
  v => `((${v} * (${v} + 1u)) & 1u) == 0`,    // n*(n+1) always even
  v => `(${v} | 1u) != 0u`,                    // odd/nonzero guarantee
  v => `(unsigned)(${v} - ${v}) == 0U`,        // self-subtraction always 0
  // ((v ^ (v+1)) & ~(v ^ (v+1))) == 0:
  // let D = v^(v+1); then D & ~D = 0 by bitwise law — always true.
  v => `((${v} ^ (${v} + 1U)) & ~(${v} ^ (${v} + 1U))) == 0U`,
  // ((v & ~(v & ~v)) == v):
  // v & ~v = 0, ~0 = 0xFFFFFFFF, v & 0xFFFFFFFF = v — always true.
  v => `((unsigned)(${v}) & ~((unsigned)(${v}) & ~(unsigned)(${v}))) == (unsigned)(${v})`,
];

// ── Two-variable TRUE predicates ─────────────────────────────────────────────
// Each function takes two volatile-var names and returns a predicate string.
const TRUE_PREDS_2V = [
  // Absorption law: a & (a | b) == a — always true in Boolean algebra
  (a, b) => `((unsigned)(${a}) & ((unsigned)(${a}) | (unsigned)(${b}))) == (unsigned)(${a})`,
  // OR dominates AND: (a | b) >= (a & b) — every bit in a&b is also in a|b
  (a, b) => `((unsigned)(${a}) | (unsigned)(${b})) >= ((unsigned)(${a}) & (unsigned)(${b}))`,
  // Commutative addition in unsigned arithmetic
  (a, b) => `((unsigned)(${a}) + (unsigned)(${b})) == ((unsigned)(${b}) + (unsigned)(${a}))`,
];

// ── FALSE predicates ─────────────────────────────────────────────────────────
const FALSE_PREDS = [
  v => `(${v} & ~${v}) != 0`,
  v => `(${v} ^ ${v}) != 0`,
  v => `(unsigned)(${v} - ${v}) != 0`,         // always zero
  v => `(${v} & 0u) != 0`,                     // mask with 0
  v => `(unsigned)(${v} * 0U) != 0U`,          // product with 0 is always 0
  // 0 > 0xFFFFFFFF in unsigned: impossible
  v => `((unsigned)(${v} & ~${v}) > (unsigned)(${v} | ~${v}))`,
];

const truePred  = v => TRUE_PREDS [rng() % TRUE_PREDS.length ](v);
const falsePred = v => FALSE_PREDS[rng() % FALSE_PREDS.length](v);

// Wrap randomly-chosen executable statements in always-true guards.
// Dead else branch contains an always-false predicate with junk code.
// density = probability [0,1] that an eligible statement gets wrapped.
function injectOpaques(body, density = 0.35) {
  const lines = body.split('\n');
  const out   = [];
  let injected = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    const indent  = line.match(/^(\s*)/)[1];

    // Only wrap plain assignment / call statements, not declarations or control flow
    const eligible =
      trimmed.length > 3 &&
      trimmed.endsWith(';') &&
      !trimmed.startsWith('//') &&
      !trimmed.startsWith('#') &&
      !trimmed.startsWith('}') &&
      !trimmed.startsWith('case ') &&
      !trimmed.startsWith('default:') &&
      !/^(int|char|long|unsigned|float|double|void|short|struct|typedef)\b/.test(trimmed) &&
      !/^(volatile|static|extern|const|return|break|continue)\b/.test(trimmed) &&
      !/^[A-Za-z_]\w*\s+\*?[A-Za-z_]/.test(trimmed);

    if (eligible && (rng() / 0x100000000) < density) {
      const dv = rs();

      // ~25% of the time use a two-variable predicate for more structural variety
      if ((rng() % 4) === 0) {
        const a = mkVol(), b = mkVol();
        const pred = TRUE_PREDS_2V[rng() % TRUE_PREDS_2V.length](a.v, b.v);
        out.push(`${indent}{ ${a.decl} ${b.decl} volatile unsigned ${dv} = 0x${(rng()>>>0).toString(16).toUpperCase()}U;`);
        out.push(`${indent}  if (${pred}) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(`${indent}    if (${falsePred(dv)}) { ${dv} ^= ~${dv}; }`);
        out.push(`${indent}  }`);
        out.push(`${indent}}`);
      } else {
        const a = mkVol();
        out.push(`${indent}{ ${a.decl} volatile unsigned ${dv} = 0x${(rng()>>>0).toString(16).toUpperCase()}U;`);
        out.push(`${indent}  if (${truePred(a.v)}) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(`${indent}    if (${falsePred(dv)}) { ${dv} ^= ~${dv}; }`);
        out.push(`${indent}  }`);
        out.push(`${indent}}`);
      }
      injected++;
    } else {
      out.push(line);
    }
  }

  return { result: out.join('\n'), injected };
}

module.exports = { injectOpaques, mkVol, TRUE_PREDS, TRUE_PREDS_2V, FALSE_PREDS };
