'use strict';
// ── BOGUS CONTROL FLOW (BCF) ─────────────────────────────────────────────────
// Reference: Junod et al., "Obfuscator-LLVM" (2015); Collberg 1997 §3.5
//
// Wraps statements in an always-true guard. The dead else-branch contains a
// REALISTIC-LOOKING clone of the real statement with perturbed constants.
//
// Key difference from opaque.js:
//   opaque.js  → dead branch: trivial junk (dv ^= ~dv)
//   bogus_cf.js → dead branch: same variable names, different constants
//                 looks like a genuine alternate computation path
//
// What this defeats:
//   Pattern-based de-obfuscation (D-810, deflat) — fake branches are
//   indistinguishable from real ones without solving the guard predicate.
//   Manual static analysis — reverser must analyze both paths.
//
// What still defeats this:
//   Z3/SMT solvers — provable in <1 ms per predicate.
//   Stronger: use pointer-aliasing predicates (Barak 2001).
// ────────────────────────────────────────────────────────────────────────────

const { rs, rng } = require('./utils');

// Perturb a statement for the dead branch: replace integer constants with
// slightly different values so it looks like a real alternate computation.
function perturbConsts(stmt) {
  // (?<!\.) lookbehind prevents perturbing the decimal part of float literals (2.5 → 2.5)
  // (?![.e]) lookahead prevents perturbing integers before decimal point or exponent
  return stmt.replace(/(?<!\.)\b([2-9][0-9]*|[1-9][0-9]+)\b(?![.e])/g, (m) => {
    const v = parseInt(m, 10);
    return String(v + (rng() % 7) + 1);
  });
}

// A statement is safe to clone if it has no function calls and no pointer
// member access — otherwise the perturbed clone might have unpredictable
// (though unreachable) semantics that trip strict compilers.
function safeToClone(stmt) {
  return !/\w+\s*\(/.test(stmt) && !stmt.includes('->');
}

// Wrap randomly-chosen executable statements in an always-true guard.
// Dead else-branch: a convincing perturbed copy (or a no-op if unsafe to clone).
// density = probability [0,1] that an eligible statement gets wrapped.
function injectBCF(body, density = 0.25) {
  const lines = body.split('\n');
  const out   = [];
  let injected = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    const indent  = line.match(/^(\s*)/)[1];

    const eligible =
      trimmed.length > 5 &&
      trimmed.endsWith(';') &&
      !trimmed.startsWith('//') &&
      !trimmed.startsWith('#') &&
      !trimmed.startsWith('{') &&        // skip compound statement openers (opaque/BCF lines)
      !trimmed.startsWith('}') &&        // closing braces (e.g. "} while (...);") are not statements
      !trimmed.startsWith('case ') &&
      !trimmed.startsWith('default:') &&
      !/^(int|char|long|unsigned|float|double|void|short|struct|typedef)\b/.test(trimmed) &&
      !/^(volatile|static|extern|const|return|break|continue|switch|for|while|if)\b/.test(trimmed) &&
      // Skip user-defined type declarations (e.g. "Point b = ...;") — wrapping them
      // inside an opaque block scopes the declaration to that block.
      !/^[A-Za-z_]\w*\s+\*?[A-Za-z_]/.test(trimmed);

    if (eligible && (rng() / 0x100000000) < density) {
      const v   = rs();
      const val = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');

      const deadStmt = safeToClone(trimmed)
        ? perturbConsts(trimmed)
        : '(void)0;';

      out.push(`${indent}{ volatile unsigned ${v} = 0x${val}U;`);
      out.push(`${indent}  if ((${v} | ~${v}) != 0U) {`);
      out.push(`${indent}    ${trimmed}`);
      out.push(`${indent}  } else {`);
      out.push(`${indent}    ${deadStmt}`);
      out.push(`${indent}  }`);
      out.push(`${indent}}`);
      injected++;
    } else {
      out.push(line);
    }
  }

  return { result: out.join('\n'), injected };
}

module.exports = { injectBCF };
