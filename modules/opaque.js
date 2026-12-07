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

// Two DISTINCT volatile locals — used for pointer-address predicates.
// At runtime their addresses are always different (separate stack slots).
// Z3 BV theory treats &p and &q as independent free symbolics → can't prove ≠.
function mkVolPair() {
  const p  = rs(), q  = rs();
  const v1 = ((rng() | 1) >>> 0).toString(16).toUpperCase();
  const v2 = ((rng() | 2) >>> 0).toString(16).toUpperCase();
  return {
    declP: `volatile unsigned ${p} = 0x${v1}U;`,
    declQ: `volatile unsigned ${q} = 0x${v2}U;`,
    p, q,
  };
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

// ── Pointer-address TRUE predicates ──────────────────────────────────────────
// Defeat Z3-BV-based tools (D-810): Z3 BV has no memory model, so it cannot
// determine the relationship between two stack-variable addresses.  It treats
// &p and &q as independent unconstrained symbolics → cannot prove ≠ → will
// NOT eliminate these as opaque predicates.
// At runtime they are always TRUE: distinct volatile locals live at distinct
// stack addresses, and no stack address is NULL.
//
// (size_t) cast: sizeof(size_t) >= sizeof(void*) on all C99 platforms, and
// size_t is defined by <stddef.h> (pulled in by any standard header).
const TRUE_PREDS_ADDR = [
  // Two distinct stack locals have different addresses (always)
  (p, q) => `(size_t)(volatile void *)&${p} != (size_t)(volatile void *)&${q}`,
  // Stack addresses are never NULL
  (p)    => `(volatile void *)&${p} != (volatile void *)0`,
  // Addresses of two locals are never bitwise equal
  (p, q) => `((size_t)(volatile void *)&${p} ^ (size_t)(volatile void *)&${q}) != 0U`,
  // Address of p is not equal to address of q (pointer form, no cast)
  (p, q) => `(volatile void *)&${p} != (volatile void *)&${q}`,
];

// ── Pointer-address FALSE predicates ─────────────────────────────────────────
const FALSE_PREDS_ADDR = [
  // Two distinct stack locals NEVER have the same address
  (p, q) => `(size_t)(volatile void *)&${p} == (size_t)(volatile void *)&${q}`,
  // Stack addresses are never NULL — so the negation is always false
  (p)    => `(volatile void *)&${p} == (volatile void *)0`,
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

// Generate a realistic-looking dead-branch body (harder to identify as junk than dv^=~dv).
function deadBranchBody(dv, indent) {
  const k1 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const k2 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const sh = 1 + (rng() % 11);
  switch (rng() % 4) {
    case 0: return `${indent}    { volatile unsigned _${dv} = 0x${k1}U ^ ${dv}; _${dv} = (_${dv} << ${sh}) | (_${dv} >> ${32 - sh}); _${dv} += 0x${k2}U; (void)_${dv}; }`;
    case 1: return `${indent}    { volatile unsigned _${dv} = 0x${k1}U; _${dv} ^= ${dv} * 2654435761U; _${dv} += 0x${k2}U; (void)_${dv}; }`;
    case 2: return `${indent}    { volatile unsigned _${dv} = ~${dv} ^ 0x${k1}U; _${dv} = (_${dv} + 0x${k2}U) * 1664525U; (void)_${dv}; }`;
    default: return `${indent}    { volatile unsigned _${dv} = ${dv} ^ 0x${k1}U; _${dv} += ~_${dv} & 0x${k2}U; (void)_${dv}; }`;
  }
}

// Wrap randomly-chosen executable statements in always-true guards.
// Dead else branch contains an always-false predicate + realistic-looking junk.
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
      const dv   = rs();
      const dvHex = (rng() >>> 0).toString(16).toUpperCase();
      const roll  = rng() % 12;

      if (roll === 0) {
        // ~8%: three-variable algebraic predicate
        const a = mkVol(), b = mkVol(), c = mkVol();
        const pred = TRUE_PREDS_3V[rng() % TRUE_PREDS_3V.length](a.v, b.v, c.v);
        out.push(`${indent}{ ${a.decl} ${b.decl} ${c.decl} volatile unsigned ${dv} = 0x${dvHex}U;`);
        out.push(`${indent}  if (${pred}) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(deadBranchBody(dv, indent));
        out.push(`${indent}  }`);
        out.push(`${indent}}`);

      } else if (roll === 1) {
        // ~8%: pointer-address predicate (defeats Z3-BV / D-810)
        const pp = mkVolPair();
        const pt = TRUE_PREDS_ADDR[rng() % TRUE_PREDS_ADDR.length](pp.p, pp.q);
        const pf = FALSE_PREDS_ADDR[rng() % FALSE_PREDS_ADDR.length](pp.p, pp.q);
        out.push(`${indent}{ ${pp.declP} ${pp.declQ} volatile unsigned ${dv} = 0x${dvHex}U;`);
        out.push(`${indent}  if (${pt}) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(`${indent}    if (${pf}) {`);
        out.push(deadBranchBody(dv, indent));
        out.push(`${indent}    }`);
        out.push(`${indent}  }`);
        out.push(`${indent}}`);

      } else if (roll === 2) {
        // ~8%: single-addr NULL check (stack pointer never NULL)
        const pp = mkVolPair();
        const pt = TRUE_PREDS_ADDR[1](pp.p);     // &p != NULL
        const pf = FALSE_PREDS_ADDR[1](pp.q);    // &q == NULL
        out.push(`${indent}{ ${pp.declP} ${pp.declQ} volatile unsigned ${dv} = 0x${dvHex}U;`);
        out.push(`${indent}  if (${pt}) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(`${indent}    if (${pf}) {`);
        out.push(deadBranchBody(dv, indent));
        out.push(`${indent}    }`);
        out.push(`${indent}  }`);
        out.push(`${indent}}`);

      } else if (roll === 3) {
        // ~8%: chained AND of a pointer predicate AND a bitwise predicate
        const pp = mkVolPair();
        const a  = mkVol();
        const pt1 = TRUE_PREDS_ADDR[0](pp.p, pp.q);
        const pt2 = truePred(a.v);
        out.push(`${indent}{ ${pp.declP} ${pp.declQ} ${a.decl} volatile unsigned ${dv} = 0x${dvHex}U;`);
        out.push(`${indent}  if ((${pt1}) && (${pt2})) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(deadBranchBody(dv, indent));
        out.push(`${indent}  }`);
        out.push(`${indent}}`);

      } else if (roll === 4) {
        // ~8%: chain two independent bitwise predicates with AND
        const a1 = mkVol(), a2 = mkVol();
        const pred1 = TRUE_PREDS[rng() % TRUE_PREDS.length](a1.v);
        const pred2 = TRUE_PREDS[rng() % TRUE_PREDS.length](a2.v);
        out.push(`${indent}{ ${a1.decl} ${a2.decl} volatile unsigned ${dv} = 0x${dvHex}U;`);
        out.push(`${indent}  if ((${pred1}) && (${pred2})) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(deadBranchBody(dv, indent));
        out.push(`${indent}  }`);
        out.push(`${indent}}`);

      } else if (roll <= 6) {
        // ~25%: two-variable bitwise predicate
        const a = mkVol(), b = mkVol();
        const pred = TRUE_PREDS_2V[rng() % TRUE_PREDS_2V.length](a.v, b.v);
        out.push(`${indent}{ ${a.decl} ${b.decl} volatile unsigned ${dv} = 0x${dvHex}U;`);
        out.push(`${indent}  if (${pred}) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(deadBranchBody(dv, indent));
        out.push(`${indent}  }`);
        out.push(`${indent}}`);

      } else {
        // ~33%: single-variable bitwise predicate (baseline)
        const a = mkVol();
        out.push(`${indent}{ ${a.decl} volatile unsigned ${dv} = 0x${dvHex}U;`);
        out.push(`${indent}  if (${truePred(a.v)}) {`);
        out.push(`${indent}    ${trimmed}`);
        out.push(`${indent}  } else {`);
        out.push(deadBranchBody(dv, indent));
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

module.exports = {
  injectOpaques, mkVol, mkVolPair,
  TRUE_PREDS, TRUE_PREDS_2V, TRUE_PREDS_3V, TRUE_PREDS_ADDR,
  FALSE_PREDS, FALSE_PREDS_ADDR,
};
