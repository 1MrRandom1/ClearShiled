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

const { rng } = require('./utils');
const { TRUE_PREDS, TRUE_PREDS_2V, TRUE_PREDS_3V, mkVol } = require('./opaque');

// Perturb a statement for the dead branch: replace integer constants with
// slightly different values so it looks like a real alternate computation.
function perturbConsts(stmt) {
  return stmt.replace(/(?<!\.)\b([2-9][0-9]*|[1-9][0-9]+)\b(?![.e])/g, (m) => {
    const v = parseInt(m, 10);
    return String(v + (rng() % 7) + 1);
  });
}

function safeToClone(stmt) {
  return !/\w+\s*\(/.test(stmt) && !stmt.includes('->');
}

// Generate a realistic-looking but dead bit-computation compound statement.
// Used when the real statement cannot be safely cloned (has calls / arrow ops).
function genDeadCompute() {
  const v  = '_d' + (rng() >>> 0).toString(16).slice(-4);
  const k1 = (rng() >>> 0).toString(16).toUpperCase().padStart(4, '0');
  const k2 = (rng() >>> 0).toString(16).toUpperCase().padStart(4, '0');
  const sh = 1 + (rng() % 11);           // 1..11
  const sr = 32 - sh;
  switch (rng() % 4) {
    case 0: // rotate + XOR
      return `{ volatile unsigned ${v} = 0x${k1}U; ${v} = (${v} << ${sh}) | (${v} >> ${sr}); ${v} ^= 0x${k2}U; (void)${v}; }`;
    case 1: // multiply-xorshift (hash-like)
      return `{ volatile unsigned ${v} = 0x${k1}U * 2654435761U; ${v} ^= ${v} >> ${sh}; ${v} += 0x${k2}U; (void)${v}; }`;
    case 2: // ADD + complement + shift
      return `{ volatile unsigned ${v} = 0x${k1}U; ${v} += ~${v} ^ 0x${k2}U; ${v} >>= ${sh}; (void)${v}; }`;
    default: // XOR chain
      return `{ volatile unsigned ${v} = 0x${k1}U ^ 0x${k2}U; ${v} ^= (${v} << ${sh}) + 0x${k2}U; (void)${v}; }`;
  }
}

// Build a diverse always-true guard block. 25% of guards use two volatile
// variables (TRUE_PREDS_2V); the rest draw from TRUE_PREDS.
// This eliminates the uniform `v|~v` fingerprint that pattern-based
// de-obfuscators grep for.
function buildGuard(indent, trimmed, deadStmt) {
  const roll = rng() % 8;
  if (roll === 0) {
    // 3-variable algebraic predicate
    const a = mkVol(), b = mkVol(), c = mkVol();
    const pred = TRUE_PREDS_3V[rng() % TRUE_PREDS_3V.length](a.v, b.v, c.v);
    return [
      `${indent}{ ${a.decl} ${b.decl} ${c.decl}`,
      `${indent}  if (${pred}) {`,
      `${indent}    ${trimmed}`,
      `${indent}  } else {`,
      `${indent}    ${deadStmt}`,
      `${indent}  }`,
      `${indent}}`,
    ];
  } else if (roll <= 2) {
    // 2-variable predicate
    const a = mkVol(), b = mkVol();
    const pred = TRUE_PREDS_2V[rng() % TRUE_PREDS_2V.length](a.v, b.v);
    return [
      `${indent}{ ${a.decl} ${b.decl}`,
      `${indent}  if (${pred}) {`,
      `${indent}    ${trimmed}`,
      `${indent}  } else {`,
      `${indent}    ${deadStmt}`,
      `${indent}  }`,
      `${indent}}`,
    ];
  } else {
    // 1-variable predicate (most common)
    const a = mkVol();
    const pred = TRUE_PREDS[rng() % TRUE_PREDS.length](a.v);
    return [
      `${indent}{ ${a.decl}`,
      `${indent}  if (${pred}) {`,
      `${indent}    ${trimmed}`,
      `${indent}  } else {`,
      `${indent}    ${deadStmt}`,
      `${indent}  }`,
      `${indent}}`,
    ];
  }
}

// Wrap the dead-compute body in a volatile for-loop that iterates exactly once.
// The loop is unreachable (the outer if-guard is always true), but decompilers
// must analyze the loop structure and its iteration variable — adding loop entropy
// to the CFG and increasing cyclomatic complexity of the dead path.
function genDeadLoop() {
  const loopVar = '_fl' + (rng() >>> 0).toString(16).slice(-4);
  return `for (volatile int ${loopVar} = 0; ${loopVar} < 1; ${loopVar}++) ${genDeadCompute()}`;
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
      !trimmed.startsWith('{') &&
      !trimmed.startsWith('}') &&
      !trimmed.startsWith('case ') &&
      !trimmed.startsWith('default:') &&
      !/^(int|char|long|unsigned|float|double|void|short|struct|typedef)\b/.test(trimmed) &&
      !/^(volatile|static|extern|const|return|break|continue|switch|for|while|if)\b/.test(trimmed) &&
      !/^[A-Za-z_]\w*\s+\*?[A-Za-z_]/.test(trimmed);

    if (eligible && (rng() / 0x100000000) < density) {
      // 25% of dead branches use a fake loop (adds loop entropy to dead CFG path).
      // Loop-wrap only the genDeadCompute path; perturbed-clone stays as a statement.
      const useLoop = rng() % 4 === 0;
      const deadStmt = safeToClone(trimmed)
        ? perturbConsts(trimmed)
        : (useLoop ? genDeadLoop() : genDeadCompute());
      out.push(...buildGuard(indent, trimmed, deadStmt));
      injected++;
    } else {
      out.push(line);
    }
  }

  return { result: out.join('\n'), injected };
}

module.exports = { injectBCF };
