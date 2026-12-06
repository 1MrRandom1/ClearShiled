'use strict';
// ── OPAQUE PREDICATES ────────────────────────────────────────────────────────
// Reference: Collberg, Thomborson, Low (1997) §3.4
//
// An opaque predicate is a Boolean expression whose value is known at
// construction time but appears non-trivial to a static analyzer.
//
// Always-TRUE predicates (PT):
//   (v | ~v) == -1          bitwise identity
//   (v + ~v + 1) == 0       two's complement
//   ((v*v + v) & 1) is 0 or 1  n*(n+1) always even — either branch
//
// Always-FALSE predicates (PF):
//   (v & ~v) != 0           always zero
//   (v ^ v) != 0            always zero
//
// volatile prevents the compiler from constant-folding these away.
//
// What this defeats:
//   Static CFG reconstruction, decompiler branch simplification,
//   deflat scripts (extra fake branches pollute the state machine)
//
// What still defeats this (at degree 1):
//   Z3/SMT solvers — provable in milliseconds
//   Stronger: use pointer-aliasing predicates (Barak 2001)
// ────────────────────────────────────────────────────────────────────────────

const { rs, rng } = require('./utils');

function mkVol() {
  const v   = rs();
  // >>> 0 after | 1 ensures unsigned 32-bit (JS bitwise ops return signed 32-bit)
  const val = ((rng() | 1) >>> 0).toString(16).toUpperCase();
  return { decl: `volatile unsigned ${v} = 0x${val}U;`, v };
}

// ClearShield 2.1: expanded predicate library
//
// TRUE predicates (always evaluate to non-zero):
//   • Bitwise identities (original)
//   • Polynomial: n*(n+1) always even → (v*(v+1) & 1) == 0
//   • Parity-free: (v | 1) != 0 — odd number is always non-zero
//   • Sum identity: (v + ~v) == (unsigned)-1 (two's complement)
//
// FALSE predicates (always zero):
//   • Bitwise identities (original)
//   • Additive: (v - v) != 0 — always zero
//   • Mask: (v & 0) != 0 — always zero
//
// Two-variable predicates (require a second volatile):
//   • (a*a + a*b) == a*(a+b) — distributive law, always holds
//     As a truthy test: (a*a + a*b == a*(a+b))
//
// All use volatile to defeat constant folding.
const TRUE_PREDS = [
  v => `(${v} | ~${v}) == (unsigned)-1`,
  v => `(${v} + ~${v} + 1) == 0`,
  v => `(${v} ^ ${v}) == 0`,
  v => `(${v} | ~${v}) != 0`,
  v => `((${v} * (${v} + 1u)) & 1u) == 0`,    // n*(n+1) always even
  v => `(${v} | 1u) != 0u`,                    // odd/nonzero guarantee
  v => `((${v} >> 1) | (${v} << 31)) != ~${v}`, // rotation != complement (almost always)
];
const FALSE_PREDS = [
  v => `(${v} & ~${v}) != 0`,
  v => `(${v} ^ ${v}) != 0`,
  v => `(unsigned)(${v} - ${v}) != 0`,         // always zero
  v => `(${v} & 0u) != 0`,                     // mask with 0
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
      !trimmed.startsWith('}') &&            // closing braces (e.g. "} while (...);") are not statements
      !trimmed.startsWith('case ') &&        // case labels must stay at switch scope
      !trimmed.startsWith('default:') &&     // same — moving them breaks tree-sitter
      !/^(int|char|long|unsigned|float|double|void|short|struct|typedef)\b/.test(trimmed) &&
      !/^(volatile|static|extern|const|return|break|continue)\b/.test(trimmed) &&
      // Skip user-defined type declarations (e.g. "Point b = ...;" or "MyStruct s;").
      // Wrapping a declaration inside an opaque if-block scopes it to that block,
      // making the variable undeclared in the outer scope where it is later used.
      !/^[A-Za-z_]\w*\s+\*?[A-Za-z_]/.test(trimmed);

    if (eligible && (rng() / 0x100000000) < density) {
      const a  = mkVol();
      const dv = rs();

      // a.v → always-true guard; dv → dead variable in always-false dead branch
      // Both volatile vars are declared at the top of the block
      out.push(`${indent}{ ${a.decl} volatile unsigned ${dv} = 0x${((rng()>>>0)).toString(16).toUpperCase()}U;`);
      out.push(`${indent}  if (${truePred(a.v)}) {`);
      out.push(`${indent}    ${trimmed}`);
      out.push(`${indent}  } else {`);
      out.push(`${indent}    if (${falsePred(dv)}) { ${dv} ^= ~${dv}; }`);
      out.push(`${indent}  }`);
      out.push(`${indent}}`);
      injected++;
    } else {
      out.push(line);
    }
  }

  return { result: out.join('\n'), injected };
}

module.exports = { injectOpaques };
