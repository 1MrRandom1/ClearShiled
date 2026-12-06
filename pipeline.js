'use strict';
// ── OBFUSCATION PIPELINE ─────────────────────────────────────────────────────
// ClearShield 2.1  (2.0-compatible API: run(src, opts, level) still works)
//
// Pipeline order:
//   1.  Strip comments
//   2.  Anti-debug header
//   3.  Junk functions
//   4.  XOR/multi-layer string encryption  (strenc2, degree=1/2/3)
//   5.  Stack strings           (complement when XOR disabled)
//   5b. Variable splitting      (BEFORE CFG — patterns need plain declarations)
//   6.  Opaque predicates       (BEFORE CFG — injected into plain stmts)
//   7.  CFG flattening          (multi-strategy A/B/C per 2.1)
//   8.  Bogus Control Flow
//   9.  Indirect calls
//  10.  MBA transforms          (multi-variant identities per 2.1)
//  11.  Constant encoding
//  12.  Symbol renaming
//  13.  Whitespace compact      (MAX only)
//
// 2.1 additions:
//   opts.seed             — integer or string; makes RNG deterministic (reproducible build)
//   opts.cfgStrategy      — 'A'|'B'|'C'|'auto' (auto = random per function)
//   opts.strDegree        — 1|2|3  — string encoding scheme (overrides level default)
//   opts.functionPolicies — { fnName: 'max'|'standard'|'light'|'none' }
//   opts.diversify        — false(default)/true — if true, reseed even when seed is set
//   meta.perFunction      — per-function transform record
//   meta.buildSeed        — seed used for this build
// ────────────────────────────────────────────────────────────────────────────

const { reseed, seedWith, stripComments, findFunctions } = require('./modules/utils');
const { flattenCFG }         = require('./modules/cfg2/index');
const { applyMBA }           = require('./modules/mba2/index');
const { resetVariantIdx }    = require('./modules/mba2/identities');
const { stackifyStrings }    = require('./modules/stack_strings');
const { xorStrings2 }        = require('./modules/strenc2/index');
const { splitVariables }     = require('./modules/var_split');
const { renameSymbols }      = require('./modules/rename');
const { genJunkFunctions }   = require('./modules/junk');
const { genAntiDebugHeader } = require('./modules/antidebug');
const { injectOpaques }      = require('./modules/opaque');
const { injectBCF }          = require('./modules/bogus_cf');
const { encodeConstants }    = require('./modules/const_encode');
const { indirectCalls }      = require('./modules/indirect');
const { resolvePolicy }      = require('./modules/policy');

const DEFAULT_OPTS = {
  cfg:              true,
  mba:              true,
  mba_degree:       2,
  stk:              true,
  xor:              true,
  vsplit:           true,
  rename:           true,
  junk:             true,
  param:            false,
  adbg:             true,
  opaque:           true,
  bcf:              true,
  indirect:         true,
  constenc:         true,
  cfgStrategy:      'auto',  // 2.1: A|B|C|auto
  strDegree:        null,    // 2.1: null=level-derived, 1/2/3=explicit
  functionPolicies: null,    // 2.1: per-function overrides
  seed:             null,    // 2.1: deterministic seed
  diversify:        false,   // 2.1: re-randomize even when seed is set
};

function run(src, userOpts = {}, level = 2) {
  const opts = { ...DEFAULT_OPTS, ...userOpts };

  // ── Seeding ─────────────────────────────────────────────────────────────────
  let buildSeed;
  if (opts.seed !== null && opts.seed !== undefined && !opts.diversify) {
    seedWith(opts.seed);
    buildSeed = opts.seed;
  } else {
    reseed();
    buildSeed = null;
  }
  resetVariantIdx();  // reset MBA variant rotation for deterministic output

  // ── Level presets ────────────────────────────────────────────────────────────
  if (level === 1) {
    opts.cfg = false; opts.mba = false; opts.vsplit = false;
    opts.junk = false; opts.param = false; opts.adbg = false;
    opts.opaque = false; opts.bcf = false; opts.indirect = false;
    opts.xor = false; opts.constenc = false;
    opts.mba_degree = 1;
  }
  if (level >= 3) {
    opts.mba_degree = 4;
  }

  const techniques   = [], skipped = [];
  const perFunction  = {};  // 2.1: per-function transform record
  const stats = {
    blocks: 0, mbaOps: 0, strings: 0, vsplit: 0,
    renamed: 0, opaques: 0, bcf: 0, indirect: 0, constEnc: 0,
    cfgStrategies: { A: 0, B: 0, C: 0 },
  };
  let strPreamble = '';

  // ── 1. Strip comments ───────────────────────────────────────────────────────
  let result = stripComments(src);

  // ── 2. Anti-debug header ────────────────────────────────────────────────────
  let header = `/* [ClearShield 2.1 | CFG${opts.cfgStrategy !== 'A' ? '-multi' : ''} | ` +
               `${new Date().toISOString().slice(0,10)}] */\n`;
  if (opts.adbg) {
    header += genAntiDebugHeader();
    techniques.push('Anti-debug / anti-optimizer markers');
  } else skipped.push('Anti-debug markers');

  // ── 3. Junk functions ───────────────────────────────────────────────────────
  if (opts.junk) {
    header += genJunkFunctions(level >= 3 ? 8 : 4);
    techniques.push('Junk function injection');
  } else skipped.push('Junk functions');

  // ── 4. String encryption ────────────────────────────────────────────────────
  if (opts.xor) {
    // 2.1: degree selection — opts.strDegree overrides level default
    const deg = opts.strDegree !== null && opts.strDegree !== undefined
      ? opts.strDegree
      : (level >= 3 ? 2 : 1);
    const { result: r, preamble, count } = xorStrings2(result, deg);
    result = r;
    strPreamble = preamble;
    stats.strings += count;
    const schemeNames = { 1: 'XOR', 2: 'XOR+additive-roll', 3: 'XOR+two-layer' };
    techniques.push(`String encryption — ${count} strings, scheme: ${schemeNames[deg] || deg} (degree ${deg})`);
  } else skipped.push('String encryption');

  // ── 5. Stack strings ────────────────────────────────────────────────────────
  if (opts.stk && !opts.xor) {
    const { result: r, count } = stackifyStrings(result);
    result = r; stats.strings += count;
    techniques.push(`Stack string building — ${count} strings`);
  } else if (!opts.xor) skipped.push('Stack string building');

  // ── 5b. Variable splitting (BEFORE CFG) ─────────────────────────────────────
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

  // ── 6. Opaque predicates (BEFORE CFG) ───────────────────────────────────────
  if (opts.opaque) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      try {
        const { opts: fnOpts } = resolvePolicy(fn.name, opts, level, opts.functionPolicies);
        if (!fnOpts.opaque) return;
        const density = level >= 3 ? 0.5 : 0.3;
        const { result: r, injected } = injectOpaques(fn.body, density);
        stats.opaques += injected;
        if (!perFunction[fn.name]) perFunction[fn.name] = {};
        perFunction[fn.name].opaques = injected;
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + r + '\n}\n' + result.slice(fn.end + 1);
      } catch (_) {}
    });
    if (stats.opaques > 0)
      techniques.push(`Opaque predicates — ${stats.opaques} (expanded predicate library in 2.1)`);
    else skipped.push('Opaque predicates (no eligible statements)');
  } else skipped.push('Opaque predicates');

  // ── 7. CFG flattening (multi-strategy in 2.1) ───────────────────────────────
  if (opts.cfg) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      if (fn.name === 'main' && level < 3) return;
      try {
        const { level: fnLevel, opts: fnOpts } = resolvePolicy(fn.name, opts, level, opts.functionPolicies);
        if (!fnOpts.cfg) return;
        const retType = fn.sig.split(fn.name)[0];
        // 2.1: pass cfgStrategy so each function may use a different emitter
        const flat = flattenCFG(fn.body, retType, { cfgStrategy: opts.cfgStrategy });
        if (!flat) return;
        stats.blocks += flat.blockCount;
        // Track which strategy was used (emitter_multi.js returns strategy in flat.strategy)
        if (flat.strategy && stats.cfgStrategies[flat.strategy] !== undefined)
          stats.cfgStrategies[flat.strategy]++;
        if (!perFunction[fn.name]) perFunction[fn.name] = {};
        perFunction[fn.name].cfgBlocks   = flat.blockCount;
        perFunction[fn.name].cfgStrategy = flat.strategy || 'A';
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + flat.code + '\n}\n' + result.slice(fn.end + 1);
      } catch (_) {}
    });
    const strategyStr = Object.entries(stats.cfgStrategies)
      .filter(([,v]) => v > 0).map(([k,v]) => `${k}×${v}`).join('+') || 'A';
    techniques.push(`CFG flattening — ${stats.blocks} blocks, strategies: ${strategyStr}`);
  } else skipped.push('CFG flattening');

  // ── 8. Bogus Control Flow ────────────────────────────────────────────────────
  if (opts.bcf) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      try {
        const { opts: fnOpts } = resolvePolicy(fn.name, opts, level, opts.functionPolicies);
        if (!fnOpts.bcf) return;
        const density = level >= 3 ? 0.35 : 0.2;
        const { result: r, injected } = injectBCF(fn.body, density);
        stats.bcf += injected;
        if (!perFunction[fn.name]) perFunction[fn.name] = {};
        perFunction[fn.name].bcf = injected;
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + r + '\n}\n' + result.slice(fn.end + 1);
      } catch (_) {}
    });
    if (stats.bcf > 0)
      techniques.push(`Bogus control flow — ${stats.bcf} dead branches`);
    else skipped.push('Bogus control flow (no eligible statements)');
  } else skipped.push('Bogus control flow');

  // ── 9. Indirect calls ────────────────────────────────────────────────────────
  if (opts.indirect) {
    const { result: r, count } = indirectCalls(result);
    result = r; stats.indirect = count;
    if (count > 0)
      techniques.push(`Indirect calls — ${count} calls via function pointers`);
    else skipped.push('Indirect calls (no eligible calls)');
  } else skipped.push('Indirect calls');

  // ── 10. MBA transforms ───────────────────────────────────────────────────────
  if (opts.mba) {
    const deg = opts.mba_degree || 2;
    const { result: r, opsCount } = applyMBA(result, deg);
    result = r; stats.mbaOps = opsCount;
    techniques.push(`MBA transforms — ${opsCount} ops, degree-${deg}, multi-variant identities`);
  } else skipped.push('MBA transforms');

  // ── 11. Constant encoding ─────────────────────────────────────────────────────
  if (opts.constenc) {
    const { result: r, count } = encodeConstants(result);
    result = r; stats.constEnc = count;
    if (count > 0)
      techniques.push(`Constant encoding — ${count} literals XOR-split`);
    else skipped.push('Constant encoding (no eligible literals)');
  } else skipped.push('Constant encoding');

  // Inject decode preamble before rename
  if (strPreamble) result = strPreamble + result;

  // ── 12. Symbol renaming ───────────────────────────────────────────────────────
  if (opts.rename) {
    const { src: renamed, count } = renameSymbols(result);
    result = renamed; stats.renamed = count;
    techniques.push(`Symbol renaming — ${count} identifiers`);
  } else skipped.push('Symbol renaming');

  // ── 13. Whitespace compact (MAX only) ─────────────────────────────────────────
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
      timestamp:   new Date().toISOString(),
      buildSeed,
      perFunction,
      version: '2.1',
    }
  };
}

module.exports = { run };
