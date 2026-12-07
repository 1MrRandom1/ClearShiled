'use strict';
// ── OBFUSCATION PIPELINE ─────────────────────────────────────────────────────
// ClearShield 2.2  (backwards-compatible API)
//
// Pipeline order:
//   1.  Strip comments / parse annotations
//   2.  Anti-debug header
//   3.  Junk functions
//   4.  XOR/multi-layer string encryption  (strenc2, degree=1/2/3)
//   5.  Stack strings           (complement when XOR disabled)
//   5b. Variable splitting      (BEFORE CFG)
//   6.  CFG flattening          (strategies A/B/C/D + block splitting in 2.2)
//   7.  MBA transforms          (BEFORE opaque/BCF — protects predicates from corruption)
//   8.  Opaque predicates
//   9.  Bogus Control Flow
//  10.  Indirect calls
//  11.  Constant encoding
//  12.  Symbol renaming
//  13.  Whitespace compact      (MAX only)
//
// 2.2 additions over 2.1:
//   opts.cfgStrategy      — 'D' added (triple XOR split)
//   opts.splitBlocks      — true(default)/false — block splitting for denser CFG
//   opts.maxStmtsPerBlock — int (default 3)
//   opts.functionPolicies — now also supports 'strong' and 'critical' profiles
//   source annotations    — // @cs:<policy> before a function definition
//   meta.cfgMetrics       — per-function { originalBlocks, blocks, edges, cyclomatic }
// ────────────────────────────────────────────────────────────────────────────

const { reseed, seedWith, stripComments, findFunctions, rng } = require('./modules/utils');
const { flattenCFG }         = require('./modules/cfg2/index');
const { applyMBA }           = require('./modules/mba2/index');
const { resetVariantIdx }    = require('./modules/mba2/identities');
const { stackifyStrings }    = require('./modules/stack_strings');
const { xorStrings2 }        = require('./modules/strenc2/index');
const { splitVariables }     = require('./modules/var_split');
const { renameSymbols }      = require('./modules/rename');
const { genJunkFunctions }   = require('./modules/junk');
const { genAntiDebugHeader, genRuntimeAntiDebug } = require('./modules/antidebug');
const { injectOpaques }      = require('./modules/opaque');
const { injectBCF }          = require('./modules/bogus_cf');
const { encodeConstants }    = require('./modules/const_encode');
const { indirectCalls }      = require('./modules/indirect');
const { resolvePolicy, extractAnnotations } = require('./modules/policy');
const { injectDeadLocals } = require('./modules/dead_code');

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
  cfgStrategy:      'auto',  // 2.1: A|B|C|auto; 2.2 adds D
  strDegree:        null,    // 2.1: null=level-derived, 1/2/3=explicit
  functionPolicies: null,    // 2.1: per-function overrides
  seed:             null,    // 2.1: deterministic seed
  diversify:        false,   // 2.1: re-randomize even when seed is set
  splitBlocks:      true,    // 2.2: post-build block splitting
  maxStmtsPerBlock: 3,       // 2.2: max stmts per block before splitting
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
  resetVariantIdx();

  // ── 2.2: Extract annotations before stripping comments ──────────────────────
  const annotations = extractAnnotations(src);

  // ── Level presets ────────────────────────────────────────────────────────────
  if (level === 1) {
    opts.cfg = false; opts.mba = false; opts.vsplit = false;
    opts.junk = false; opts.param = false; opts.adbg = false;
    opts.opaque = false; opts.bcf = false; opts.indirect = false;
    opts.xor = false; opts.constenc = false;
    opts.mba_degree = 1;
  }
  if (level >= 3) {
    // Stochastic depth 3–6: same seed always gives same depth,
    // but depth varies across builds, defeating tool fingerprinting.
    opts.mba_degree = 3 + (rng() % 4);
  }

  const techniques        = [], skipped = [];
  const transformWarnings = [];   // non-fatal per-function transform errors
  const perFunction       = {};
  const cfgMetrics        = {};   // 2.2: per-function CFG metrics
  const stats = {
    blocks: 0, mbaOps: 0, strings: 0, vsplit: 0,
    renamed: 0, opaques: 0, bcf: 0, indirect: 0, constEnc: 0,
    cfgStrategies: { A: 0, B: 0, C: 0, D: 0 },
  };
  let strPreamble = '';

  // ── 1. Strip comments ───────────────────────────────────────────────────────
  let result = stripComments(src);

  // ── 2. Anti-debug header ────────────────────────────────────────────────────
  let header = `/* [ClearShield 2.2 | CFG-${opts.cfgStrategy} | ` +
               `${new Date().toISOString().slice(0,10)}] */\n`;
  if (opts.adbg) {
    header += genAntiDebugHeader();
    if (level >= 3) header += genRuntimeAntiDebug();
    techniques.push('Anti-debug / anti-optimizer markers' + (level >= 3 ? ' + runtime checks' : ''));
  } else skipped.push('Anti-debug markers');

  // ── 3. Junk functions ───────────────────────────────────────────────────────
  if (opts.junk) {
    header += genJunkFunctions(level >= 3 ? 8 : 4);
    techniques.push('Junk function injection');
  } else skipped.push('Junk functions');

  // ── 4. String encryption ────────────────────────────────────────────────────
  if (opts.xor) {
    const deg = opts.strDegree !== null && opts.strDegree !== undefined
      ? opts.strDegree
      : (level >= 3 ? 3 : 1);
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

  // ── 5b. Variable splitting ───────────────────────────────────────────────────
  if (opts.vsplit) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      const { code, count } = splitVariables(fn.body);
      stats.vsplit += count;
      result = result.slice(0, fn.start) + fn.sig + ' {\n' + code + '\n}\n' + result.slice(fn.end + 1);
    });
    if (stats.vsplit > 0) techniques.push(`Variable splitting — ${stats.vsplit} vars → 3-share XOR triples`);
    else skipped.push('Variable splitting (no simple int literals found)');
  } else skipped.push('Variable splitting');

  // ── 6. CFG flattening ────────────────────────────────────────────────────────
  if (opts.cfg) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      if (fn.name === 'main' && level < 3) return;
      try {
        const { level: fnLevel, opts: fnOpts } = resolvePolicy(fn.name, opts, level, opts.functionPolicies, annotations);
        if (!fnOpts.cfg) return;
        const retType = fn.sig.split(fn.name)[0];
        // Stochastic block granularity: 1–5 stmts per block per function
        // so each function has a different CFG density pattern.
        const perFnMaxStmts = level >= 3
          ? (1 + (rng() % 5))
          : (opts.maxStmtsPerBlock || 3);
        const flat = flattenCFG(fn.body, retType, {
          cfgStrategy:      opts.cfgStrategy,
          splitBlocks:      opts.splitBlocks,
          maxStmtsPerBlock: perFnMaxStmts,
        });
        if (!flat) return;
        stats.blocks += flat.blockCount;
        if (flat.strategy && stats.cfgStrategies[flat.strategy] !== undefined)
          stats.cfgStrategies[flat.strategy]++;
        if (!perFunction[fn.name]) perFunction[fn.name] = {};
        perFunction[fn.name].cfgBlocks         = flat.blockCount;
        perFunction[fn.name].cfgStrategy       = flat.strategy || 'A';
        perFunction[fn.name].cfgOriginalBlocks = flat.originalBlockCount;
        perFunction[fn.name].cfgEdges          = flat.edgeCount;
        perFunction[fn.name].cfgCyclomatic     = flat.cyclomaticComplexity;
        cfgMetrics[fn.name] = {
          originalBlocks:      flat.originalBlockCount,
          blocks:              flat.blockCount,
          edges:               flat.edgeCount,
          cyclomaticComplexity: flat.cyclomaticComplexity,
          strategy:            flat.strategy,
        };
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + flat.code + '\n}\n' + result.slice(fn.end + 1);
      } catch (err) {
        transformWarnings.push(`CFG/${fn.name}: ${err.message}`);
        if (process.env.CS_DEBUG) console.error(`[ClearShield] CFG error in ${fn.name}:`, err);
      }
    });
    const strategyStr = Object.entries(stats.cfgStrategies)
      .filter(([,v]) => v > 0).map(([k,v]) => `${k}×${v}`).join('+') || 'none';
    techniques.push(`CFG flattening — ${stats.blocks} blocks, strategies: ${strategyStr}`);
  } else skipped.push('CFG flattening');

  // ── 7. MBA transforms ───────────────────────────────────────────────────────
  // Runs BEFORE opaque/BCF so MBA never touches the synthetic predicate guards.
  if (opts.mba) {
    const deg = opts.mba_degree || 2;
    const { result: r, opsCount } = applyMBA(result, deg);
    result = r; stats.mbaOps = opsCount;
    techniques.push(`MBA transforms — ${opsCount} ops, degree-${deg}, registry-based identities`);
  } else skipped.push('MBA transforms');

  // ── 8. Opaque predicates ─────────────────────────────────────────────────────
  if (opts.opaque) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      try {
        const { opts: fnOpts } = resolvePolicy(fn.name, opts, level, opts.functionPolicies, annotations);
        if (!fnOpts.opaque) return;
        const density = level >= 3 ? 0.6 : 0.3;
        const { result: r, injected } = injectOpaques(fn.body, density);
        stats.opaques += injected;
        if (!perFunction[fn.name]) perFunction[fn.name] = {};
        perFunction[fn.name].opaques = injected;
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + r + '\n}\n' + result.slice(fn.end + 1);
      } catch (err) {
        transformWarnings.push(`opaque/${fn.name}: ${err.message}`);
        if (process.env.CS_DEBUG) console.error(`[ClearShield] opaque error in ${fn.name}:`, err);
      }
    });
    if (stats.opaques > 0)
      techniques.push(`Opaque predicates — ${stats.opaques}`);
    else skipped.push('Opaque predicates (no eligible statements)');
  } else skipped.push('Opaque predicates');

  // ── 9. Bogus Control Flow ────────────────────────────────────────────────────
  if (opts.bcf) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      try {
        const { opts: fnOpts } = resolvePolicy(fn.name, opts, level, opts.functionPolicies, annotations);
        if (!fnOpts.bcf) return;
        const density = level >= 3 ? 0.4 : 0.2;
        const { result: r, injected } = injectBCF(fn.body, density);
        stats.bcf += injected;
        if (!perFunction[fn.name]) perFunction[fn.name] = {};
        perFunction[fn.name].bcf = injected;
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + r + '\n}\n' + result.slice(fn.end + 1);
      } catch (err) {
        transformWarnings.push(`BCF/${fn.name}: ${err.message}`);
        if (process.env.CS_DEBUG) console.error(`[ClearShield] BCF error in ${fn.name}:`, err);
      }
    });
    if (stats.bcf > 0)
      techniques.push(`Bogus control flow — ${stats.bcf} dead branches`);
    else skipped.push('Bogus control flow (no eligible statements)');
  } else skipped.push('Bogus control flow');

  // ── 10. Indirect calls ────────────────────────────────────────────────────────
  if (opts.indirect) {
    const { result: r, count } = indirectCalls(result, level >= 3);
    result = r; stats.indirect = count;
    if (count > 0)
      techniques.push(`Indirect calls — ${count} calls via function pointers`);
    else skipped.push('Indirect calls (no eligible calls)');
  } else skipped.push('Indirect calls');

  // ── 11. Constant encoding ─────────────────────────────────────────────────────
  if (opts.constenc) {
    const { result: r, count } = encodeConstants(result);
    result = r; stats.constEnc = count;
    if (count > 0)
      techniques.push(`Constant encoding — ${count} literals XOR-split`);
    else skipped.push('Constant encoding (no eligible literals)');
  } else skipped.push('Constant encoding');

  if (strPreamble) result = strPreamble + result;

  // ── 11b. Dead local variables (level 3 only) ─────────────────────────────────
  if (level >= 3 && opts.junk) {
    result = injectDeadLocals(result, 0.75);
    techniques.push('Dead local variable injection');
  }

  // ── 12. Symbol renaming ───────────────────────────────────────────────────────
  if (opts.rename) {
    const { src: renamed, count } = renameSymbols(result);
    result = renamed; stats.renamed = count;
    techniques.push(`Symbol renaming — ${count} identifiers`);
  } else skipped.push('Symbol renaming');

  // ── 13. Whitespace compact ────────────────────────────────────────────────────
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
      cfgMetrics,
      annotations,
      transformWarnings,   // non-empty when a per-function pass threw; pipeline continued
      version: '2.2',
    }
  };
}

module.exports = { run };
