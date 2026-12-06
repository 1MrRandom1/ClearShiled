'use strict';
// ── OPAQUE PREDICATES ────────────────────────────────────────────────────────
// Reference: Collberg, Thomborson, Low (1997) §3.4
//
// An opaque predicate is a Boolean expression whose value is known at
// construction time but appears non-trivial to a static analyzer.
//
// Always-TRUE predicates (PT) — single volatile variable:
//   (v | ~v) == -1                    bitwise identity
//   (v + ~v + 1) == 0                 two's complement
//   (v ^ v) == 0                      self-XOR
//   (v | ~v) != 0                     bitwise identity non-zero form
//   ((v*(v+1)) & 1) == 0              n*(n+1) always even
//   (v | 1u) != 0u                    odd/nonzero guarantee
//   ((v - v) unsigned) == 0           self-subtraction
//   ((v^(v+1)) & ~(v^(v+1))) == 0     AND with own complement
//   (v & ~(v & ~v)) == v              absorption (v & ~v = 0, so ~0 = all ones)
//   (v & (v-1)) <= v                  LSB-clear always ≤ original (unsigned)
//   (v | (v-1)) >= v                  ORing with (v-1) can only increase
//   (v ^ (v>>1)) >= (v>>1)            Gray-code MSB property
//
// Always-TRUE predicates — two volatile variables:
//   (a & (a | b)) == a      absorption law
//   (a | b) >= (a & b)      OR dominates AND for unsigned
//   (a + b) == (b + a)      commutative addition
//   (a ^ b) == (b ^ a)      commutative XOR
//   (a | b) >= a            ORing any value can only increase
//
// Always-FALSE predicates (PF):
//   (v & ~v) != 0           always zero
//   (v ^ v) != 0            always zero
//   (v - v) != 0            always zero
//   (v & 0u) != 0           mask with 0
//   (v * 0u) != 0u          product with 0
//   ((v & ~v) > (v | ~v))   0 > 0xFFFFFFFF unsigned — impossible
//   (v & v) != v            v & v == v — always false
//   (~v) == v               no 32-bit value equals its own bitwise complement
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
  // (v & (v-1)) <= v: removing lowest set bit can only decrease (unsigned).
  // v=0: 0&0xFFFFFFFF=0 ≤ 0 ✓; v=4: 4&3=0 ≤ 4 ✓; v=0xFFFF: &0xFFFE ≤ 0xFFFF ✓
  v => `(unsigned)(${v} & ((unsigned)(${v}) - 1U)) <= (unsigned)(${v})`,
  // (v | (v-1)) >= v: ORing (v-1) adds the low-bits-below-LSB, never removes.
  // v=0: 0|0xFFFFFFFF=0xFFFFFFFF ≥ 0 ✓; v=4: 4|3=7 ≥ 4 ✓
  v => `((unsigned)(${v}) | ((unsigned)(${v}) - 1U)) >= (unsigned)(${v})`,
  // (v ^ (v>>1)) >= (v>>1): Gray-code MSB property.
  // Highest bit of (v ^ v>>1) = highest bit of v > highest bit of v>>1 ≥ v>>1.
  v => `((unsigned)(${v}) ^ ((unsigned)(${v}) >> 1U)) >= ((unsigned)(${v}) >> 1U)`,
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
  // Commutative XOR
  (a, b) => `((unsigned)(${a}) ^ (unsigned)(${b})) == ((unsigned)(${b}) ^ (unsigned)(${a}))`,
  // ORing any value can only increase: a | b ≥ a (ORing sets bits, never clears)
  (a, b) => `((unsigned)(${a}) | (unsigned)(${b})) >= (unsigned)(${a})`,
];

// ── Three-variable TRUE predicates ───────────────────────────────────────────
// Algebraic identities over three volatile variables — maximally hard to prove
// automatically since SMT must track three interrelated symbolic values.
const TRUE_PREDS_3V = [
  // Distributive law: a & (b | c) == (a & b) | (a & c)
  (a, b, c) =>
    `((unsigned)(${a}) & ((unsigned)(${b}) | (unsigned)(${c}))) == ` +
    `(((unsigned)(${a}) & (unsigned)(${b})) | ((unsigned)(${a}) & (unsigned)(${c})))`,
  // De Morgan triple: ~(a | b | c) == (~a & ~b & ~c)
  (a, b, c) =>
    `(~((unsigned)(${a}) | (unsigned)(${b}) | (unsigned)(${c}))) == ` +
    `(~(unsigned)(${a}) & ~(unsigned)(${b}) & ~(unsigned)(${c}))`,
  // Associative AND: (a & b) & c == a & (b & c)
  (a, b, c) =>
    `(((unsigned)(${a}) & (unsigned)(${b})) & (unsigned)(${c})) == ` +
    `((unsigned)(${a}) & ((unsigned)(${b}) & (unsigned)(${c})))`,
  // OR lower-bound: (a | b | c) >= a — any OR can only increase
  (a, b, c) =>
    `((unsigned)(${a}) | (unsigned)(${b}) | (unsigned)(${c})) >= (unsigned)(${a})`,
  // AND upper-bound: (a & b & c) <= a — any AND can only decrease
  (a, b, c) =>
    `((unsigned)(${a}) & (unsigned)(${b}) & (unsigned)(${c})) <= (unsigned)(${a})`,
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
  // v & v == v always, so (v & v) != v is always false
  v => `((unsigned)(${v}) & (unsigned)(${v})) != (unsigned)(${v})`,
  // ~v == v: no 32-bit value equals its own complement (~v + v = 0xFFFFFFFF ≠ 0)
  v => `(~(unsigned)(${v})) == (unsigned)(${v})`,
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
      const roll = rng() % 10;

      if (roll === 0) {
        // ~10%: three-variable algebraic predicate — hardest to prove automatically
        const a = mkVol(), b = mkVol(), c = mkVol();
        const pred = TRUE_PREDS_3V[rng() % TRUE_PREDS_3V.length](a.v, b.v, c.v);
        out.push(`${indent}{ ${a.decl} ${b.decl} ${c.decl} volatile unsigned ${dv} = 0x${(rng()>>>0).toString(16).toUpperCase()}U;`);
        out.push(`${indent}  if (${pred}) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(`${indent}    if (${falsePred(dv)}) { ${dv} ^= ~${dv}; }`);
        out.push(`${indent}  }`);
        out.push(`${indent}}`);
      } else if (roll === 1) {
        // ~10%: chain two single-variable predicates with AND
        const a1 = mkVol(), a2 = mkVol();
        const pred1 = TRUE_PREDS[rng() % TRUE_PREDS.length](a1.v);
        const pred2 = TRUE_PREDS[rng() % TRUE_PREDS.length](a2.v);
        out.push(`${indent}{ ${a1.decl} ${a2.decl} volatile unsigned ${dv} = 0x${(rng()>>>0).toString(16).toUpperCase()}U;`);
        out.push(`${indent}  if ((${pred1}) && (${pred2})) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(`${indent}    if (${falsePred(dv)}) { ${dv} ^= ~${dv}; }`);
        out.push(`${indent}  }`);
        out.push(`${indent}}`);
      } else if (roll <= 3) {
        // ~20%: two-variable predicate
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
        // ~65%: single-variable predicate (original path)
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

module.exports = { injectOpaques, mkVol, TRUE_PREDS, TRUE_PREDS_2V, TRUE_PREDS_3V, FALSE_PREDS };
