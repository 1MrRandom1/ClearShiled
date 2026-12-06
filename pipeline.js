'use strict';
// ── OBFUSCATION PIPELINE ─────────────────────────────────────────────────────
// Pipeline order matters:
//   1.  Strip comments
//   2.  Anti-debug header
//   3.  Junk functions
//   4.  XOR string encryption  (new — stronger than stack strings)
//   5.  Stack strings           (GCC compound expr fallback / complement)
//   6.  Opaque predicates       (BEFORE CFG — injected into plain stmts, not case labels)
//   7.  CFG flattening          (flattens the already-opaque-modified body)
//   8.  Bogus Control Flow      (new — convincing dead branches inside case blocks)
//   9.  Indirect calls          (new — function pointer substitution)
//  10.  Variable splitting
//  11.  MBA transforms
//  12.  Constant encoding       (new — XOR-splits integer literals)
//  13.  Symbol renaming
//  14.  Whitespace compact      (MAX level only)
// ────────────────────────────────────────────────────────────────────────────

const { reseed, stripComments, findFunctions } = require('./modules/utils');
const { flattenCFG }         = require('./modules/cfg_flatten');
const { applyMBA }           = require('./modules/mba');
const { stackifyStrings }    = require('./modules/stack_strings');
const { xorStrings }         = require('./modules/xor_strings');
const { xorStrings2 }        = require('./modules/strenc2/index');
const { splitVariables }     = require('./modules/var_split');
const { renameSymbols }      = require('./modules/rename');
const { genJunkFunctions, injectBogusParams } = require('./modules/junk');
const { genAntiDebugHeader } = require('./modules/antidebug');
const { injectOpaques }      = require('./modules/opaque');
const { injectBCF }          = require('./modules/bogus_cf');
const { encodeConstants }    = require('./modules/const_encode');
const { indirectCalls }      = require('./modules/indirect');

const DEFAULT_OPTS = {
  cfg:        true,
  mba:        true,
  mba_degree: 2,        // degree-2 by default — resists Syntia at degree 3+
  stk:        true,
  xor:        true,     // XOR string encryption
  vsplit:     true,
  rename:     true,
  junk:       true,
  param:      false,    // disabled: modifies definitions but not call sites
  adbg:       true,
  opaque:     true,     // opaque predicates
  bcf:        true,     // bogus control flow — convincing dead branches
  indirect:   true,     // indirect calls
  constenc:   true,     // constant encoding — XOR-split integer literals
};

function run(src, userOpts = {}, level = 2) {
  reseed();

  const opts = { ...DEFAULT_OPTS, ...userOpts };
  if (level === 1) {
    // Fast: strings + rename only
    opts.cfg = false; opts.mba = false; opts.vsplit = false;
    opts.junk = false; opts.param = false; opts.adbg = false;
    opts.opaque = false; opts.bcf = false; opts.indirect = false;
    opts.xor = false; opts.constenc = false;
    opts.mba_degree = 1;
  }
  if (level >= 3) {
    opts.mba_degree = 4;  // degree-4 defeats Syntia and most neural-net simplifiers
  }

  const techniques = [], skipped = [];
  const stats = { blocks: 0, mbaOps: 0, strings: 0, vsplit: 0, renamed: 0, opaques: 0, bcf: 0, indirect: 0, constEnc: 0 };
  let strPreamble = '';  // decode fn defs — injected just before rename

  // ── 1. Strip comments ───────────────────────────────────────────────────
  let result = stripComments(src);

  // ── 2. Anti-debug header ────────────────────────────────────────────────
  let header = `/* [OBF v3 | CFG+MBA+XOR+Opaque | ${new Date().toISOString().slice(0,10)}] */\n`;
  if (opts.adbg) {
    header += genAntiDebugHeader();
    techniques.push('Anti-debug / anti-optimizer markers');
  } else skipped.push('Anti-debug markers');

  // ── 3. Junk functions ───────────────────────────────────────────────────
  if (opts.junk) {
    header += genJunkFunctions(level >= 3 ? 8 : 4);
    techniques.push('Junk function injection');
  } else skipped.push('Junk functions');

  // ── 4. XOR string encryption (strenc2 — covers format strings too) ──────────
  if (opts.xor) {
    const deg = level >= 3 ? 2 : 1;  // rolling key at MAX
    const { result: r, preamble, count } = xorStrings2(result, deg);
    result = r;
    strPreamble = preamble;  // saved — injected just before rename so names stay consistent
    stats.strings += count;
    techniques.push(`XOR string encryption — ${count} strings (incl. format strings), key-degree ${deg}`);
  } else skipped.push('XOR string encryption');

  // ── 5. Stack strings (complement — catches strings XOR skipped) ─────────
  if (opts.stk && !opts.xor) {
    // Only run if XOR is off — they both process string literals
    const { result: r, count } = stackifyStrings(result);
    result = r; stats.strings += count;
    techniques.push(`Stack string building — ${count} strings`);
  } else if (!opts.xor) skipped.push('Stack string building');

  // ── 5b. Variable splitting (BEFORE CFG/opaque — CFG hoists declarations,
  //        leaving no int x=literal; patterns for vsplit to match) ──────────
  if (opts.vsplit) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      const { code, count } = splitVariables(fn.body);
      stats.vsplit += count;
      result = result.slice(0, fn.start) + fn.sig + ' {\n' + code + '\n}\n' + result.slice(fn.end + 1);
    });
    if (stats.vsplit > 0) techniques.push(`Variable splitting — ${stats.vsplit} vars → XOR pairs`);
    else skipped.push('Variable splitting (no simple int literals found)');
  } else skipped.push('Variable splitting');

  // ── 6. Opaque predicates (BEFORE CFG — become part of basic blocks) ────────
  if (opts.opaque) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      try {
        const density = level >= 3 ? 0.5 : 0.3;
        const { result: r, injected } = injectOpaques(fn.body, density);
        stats.opaques += injected;
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + r + '\n}\n' + result.slice(fn.end + 1);
      } catch (e) { /* skip */ }
    });
    if (stats.opaques > 0)
      techniques.push(`Opaque predicates — ${stats.opaques} injected (Collberg 1997, defeats deflat)`);
    else skipped.push('Opaque predicates (no eligible statements found)');
  } else skipped.push('Opaque predicates');

  // ── 7. CFG flattening ───────────────────────────────────────────────────
  if (opts.cfg) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      if (fn.name === 'main' && level < 3) return;
      try {
        const retType = fn.sig.split(fn.name)[0];
        const flat = flattenCFG(fn.body, retType);
        if (!flat) return;
        stats.blocks += flat.blockCount;
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + flat.code + '\n}\n' + result.slice(fn.end + 1);
      } catch (e) { /* skip unparseable */ }
    });
    techniques.push(`CFG flattening — ${stats.blocks} basic blocks, hash-based state IDs`);
  } else skipped.push('CFG flattening');

  // ── 8. Bogus Control Flow ───────────────────────────────────────────────────
  if (opts.bcf) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      try {
        const density = level >= 3 ? 0.35 : 0.2;
        const { result: r, injected } = injectBCF(fn.body, density);
        stats.bcf += injected;
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + r + '\n}\n' + result.slice(fn.end + 1);
      } catch (e) { /* skip */ }
    });
    if (stats.bcf > 0)
      techniques.push(`Bogus control flow — ${stats.bcf} convincing dead branches (Junod/OLLVM 2015)`);
    else skipped.push('Bogus control flow (no eligible statements)');
  } else skipped.push('Bogus control flow');

  // ── 9. Indirect calls ────────────────────────────────────────────────────
  if (opts.indirect) {
    const { result: r, count } = indirectCalls(result);
    result = r; stats.indirect = count;
    if (count > 0)
      techniques.push(`Indirect call substitution — ${count} calls via __typeof__ ptrs (breaks call graph)`);
    else skipped.push('Indirect calls (no user-defined calls found)');
  } else skipped.push('Indirect calls');

  // ── 10. MBA transforms ──────────────────────────────────────────────────
  if (opts.mba) {
    const deg = opts.mba_degree || 2;
    const { result: r, opsCount } = applyMBA(result, deg);
    result = r; stats.mbaOps = opsCount;
    techniques.push(`MBA transforms — ${opsCount} ops, degree-${deg} (Zhou et al. 2007)`);
  } else skipped.push('MBA transforms');

  // ── 11. Constant encoding ───────────────────────────────────────────────
  if (opts.constenc) {
    const { result: r, count } = encodeConstants(result);
    result = r; stats.constEnc = count;
    if (count > 0)
      techniques.push(`Constant encoding — ${count} literals XOR-split (Collberg 1997)`);
    else skipped.push('Constant encoding (no eligible literals found)');
  } else skipped.push('Constant encoding');

  // Inject decode function preamble before rename so defs + call sites are renamed together.
  if (strPreamble) result = strPreamble + result;

  // ── 12. Symbol renaming ─────────────────────────────────────────────────
  if (opts.rename) {
    const { src: renamed, count } = renameSymbols(result);
    result = renamed; stats.renamed = count;
    techniques.push(`Symbol renaming — ${count} identifiers`);
  } else skipped.push('Symbol renaming');

  // ── 13. Whitespace compact (MAX only) ───────────────────────────────────
  if (level >= 3) {
    result = result.split('\n').map(l => l.trimEnd()).filter(l => l.trim() !== '').join('\n');
  }

  const finalCode = header + result;
  const strength = Math.min(95,
    techniques.length * 5 +
    (stats.blocks   > 0 ? 12 : 0) +
    (stats.mbaOps   > 0 ? 10 : 0) +
    (stats.strings  > 0 ? 10 : 0) +
    (stats.opaques  > 0 ? 8  : 0) +
    (stats.bcf      > 0 ? 7  : 0) +
    (stats.indirect > 0 ? 6  : 0) +
    (stats.constEnc > 0 ? 5  : 0) +
    (stats.vsplit   > 0 ? 4  : 0) +
    level * 3
  );

  return {
    code: finalCode,
    techniques,
    skipped,
    stats,
    strength,
    meta: {
      originalSize:    src.length,
      obfuscatedSize:  finalCode.length,
      sizeIncreasePct: Math.round((finalCode.length / src.length - 1) * 100),
      level,
      timestamp: new Date().toISOString(),
    }
  };
}

module.exports = { run };
