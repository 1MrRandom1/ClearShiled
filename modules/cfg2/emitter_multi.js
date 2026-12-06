'use strict';
// ClearShield 2.1 — Multi-strategy CFG emitter
//
// Three dispatcher shapes to diversify the CFG pattern across functions:
//
//  A (original): XOR-split state + while/switch dispatcher
//     state = lo ^ hi; while(1) switch(lo^hi) { case X: ... }
//     Defeats: XOR-aware deflat tools looking for single-variable state
//
//  B: ADD-split state + while/switch dispatcher
//     state = (a + b) & 0xFFFFFFFF; while(1) switch((a+b)&MASK) { ... }
//     Defeats: Tools that assume XOR encoding in split-variable patterns
//
//  C: XOR-split state + if-else chain (no switch)
//     state = lo ^ hi; while(1) { if(s==X){...} else if(s==Y){...} ... }
//     Defeats: Decompilers that recover switch tables and show clean dispatchers
//
// All three are semantically equivalent.  Strategy is chosen per-function so
// different functions in the same binary use different patterns.

const { newStateId } = require('./builder');

function parseId(id) {
  return parseInt(id.replace(/^0x/, '').replace(/U$/, ''), 16) >>> 0;
}

// ── Strategy A: XOR split + switch (original; imported for reference) ────────
// (kept in emitter.js; this module adds B and C)

// ── Strategy B: ADD split + switch ───────────────────────────────────────────
function emitStrategyB(blocks, entryId, exitId, retType, rng, hoistedDecls) {
  const isVoid = /\bvoid\b/.test(retType) && !/\*/.test(retType);

  const svA    = '_sva' + (rng() >>> 0).toString(16).slice(-3);
  const svB    = '_svb' + (rng() >>> 0).toString(16).slice(-3);
  const rvName = '_rv'  + (rng() >>> 0).toString(16).slice(-4);
  const MASK   = '0xFFFFFFFFU';

  function splitInit(id) {
    const aVal = rng() >>> 0;
    // (aVal + bVal) & MASK === parseId(id)
    const bVal = ((parseId(id) - aVal) >>> 0);
    return {
      aDecl: `  unsigned int ${svA} = 0x${aVal.toString(16).toUpperCase()}U;`,
      bDecl: `  unsigned int ${svB} = 0x${bVal.toString(16).toUpperCase()}U;`,
      read:  `((${svA} + ${svB}) & ${MASK})`,
    };
  }

  function splitTransition(id) {
    const aVal = rng() >>> 0;
    const bVal = ((parseId(id) - aVal) >>> 0);
    return `${svA} = 0x${aVal.toString(16).toUpperCase()}U; ` +
           `${svB} = 0x${bVal.toString(16).toUpperCase()}U;`;
  }

  const { aDecl, bDecl, read } = splitInit(entryId);
  const lines = [];

  if (hoistedDecls && hoistedDecls.length > 0) {
    for (const d of hoistedDecls) lines.push(`  ${d}`);
  }
  lines.push(aDecl);
  lines.push(bDecl);
  if (!isVoid) lines.push(`  ${retType.trim()} ${rvName} = (${retType.trim()})0;`);

  lines.push(`  while (1) {`);
  lines.push(`    switch (${read}) {`);

  for (const b of blocks) {
    lines.push(`      case ${b.id}: {`);
    for (const s of b.stmts) lines.push(`        ${s}`);

    if (b.isRet) {
      if (!isVoid) lines.push(`        ${rvName} = (${retType.trim()})(${b.retV !== '' ? b.retV : '0'});`);
      lines.push(`        { ${splitTransition(exitId)} break; }`);
    } else if (b.cond) {
      lines.push(`        if (${b.cond}) { ${splitTransition(b.yes)} } else { ${splitTransition(b.no)} }`);
      lines.push(`        break;`);
    } else {
      lines.push(`        { ${splitTransition(b.next || exitId)} break; }`);
    }
    lines.push(`      }`);
  }

  lines.push(`      case ${exitId}: default: {`);
  if (isVoid) lines.push(`        return;`);
  else        lines.push(`        return ${rvName};`);
  lines.push(`      }`);
  lines.push(`    }`);
  lines.push(`  }`);

  return lines.join('\n');
}

// ── Strategy C: XOR split + if-else chain (no switch) ────────────────────────
function emitStrategyC(blocks, entryId, exitId, retType, rng, hoistedDecls) {
  const isVoid = /\bvoid\b/.test(retType) && !/\*/.test(retType);

  const svLo   = '_slo' + (rng() >>> 0).toString(16).slice(-3);
  const svHi   = '_shi' + (rng() >>> 0).toString(16).slice(-3);
  const svCur  = '_sc'  + (rng() >>> 0).toString(16).slice(-4);
  const rvName = '_rv'  + (rng() >>> 0).toString(16).slice(-4);

  function splitInit(id) {
    const loVal = rng() >>> 0;
    const hiVal = (loVal ^ parseId(id)) >>> 0;
    return {
      loDecl: `  unsigned int ${svLo} = 0x${loVal.toString(16).toUpperCase()}U;`,
      hiDecl: `  unsigned int ${svHi} = 0x${hiVal.toString(16).toUpperCase()}U;`,
    };
  }

  function splitTransition(id) {
    const loVal = rng() >>> 0;
    const hiVal = (loVal ^ parseId(id)) >>> 0;
    return `${svLo} = 0x${loVal.toString(16).toUpperCase()}U; ` +
           `${svHi} = 0x${hiVal.toString(16).toUpperCase()}U;`;
  }

  const { loDecl, hiDecl } = splitInit(entryId);
  const lines = [];

  if (hoistedDecls && hoistedDecls.length > 0) {
    for (const d of hoistedDecls) lines.push(`  ${d}`);
  }
  lines.push(loDecl);
  lines.push(hiDecl);
  if (!isVoid) lines.push(`  ${retType.trim()} ${rvName} = (${retType.trim()})0;`);

  lines.push(`  for (;;) {`);
  lines.push(`    unsigned int ${svCur} = (${svLo} ^ ${svHi});`);

  let first = true;
  for (const b of blocks) {
    const kw = first ? '    if' : '    else if';
    first = false;
    lines.push(`${kw} (${svCur} == ${b.id}) {`);
    for (const s of b.stmts) lines.push(`      ${s}`);

    if (b.isRet) {
      if (!isVoid) lines.push(`      ${rvName} = (${retType.trim()})(${b.retV !== '' ? b.retV : '0'});`);
      lines.push(`      ${splitTransition(exitId)}`);
    } else if (b.cond) {
      lines.push(`      if (${b.cond}) { ${splitTransition(b.yes)} } else { ${splitTransition(b.no)} }`);
    } else {
      lines.push(`      ${splitTransition(b.next || exitId)}`);
    }
    lines.push(`    }`);
  }

  // Exit block (also catches unknown states)
  lines.push(`    else {`);
  if (isVoid) lines.push(`      return;`);
  else        lines.push(`      return ${rvName};`);
  lines.push(`    }`);
  lines.push(`  }`);

  return lines.join('\n');
}

// ── Strategy selector ─────────────────────────────────────────────────────────
// Returns { code: string, strategy: 'A'|'B'|'C' }
// 'A' = XOR+switch (from emitter.js), 'B' = ADD+switch, 'C' = XOR+if-else
// 'auto' = choose randomly per function
function emitMulti(blocks, entryId, exitId, retType, rng, hoistedDecls, strategy) {
  const { emit: emitA } = require('./emitter');
  const s = strategy === 'A' ? 'A'
          : strategy === 'B' ? 'B'
          : strategy === 'C' ? 'C'
          : (['A','B','C'])[rng() % 3];
  if (s === 'B') return emitStrategyB(blocks, entryId, exitId, retType, rng, hoistedDecls);
  if (s === 'C') return emitStrategyC(blocks, entryId, exitId, retType, rng, hoistedDecls);
  return emitA(blocks, entryId, exitId, retType, rng, hoistedDecls); // A
}

// Returns { code, strategy } — strategy for per-function tracking in pipeline
function emitMultiTagged(blocks, entryId, exitId, retType, rng, hoistedDecls, strategy) {
  const { emit: emitA } = require('./emitter');
  const s = strategy === 'A' ? 'A'
          : strategy === 'B' ? 'B'
          : strategy === 'C' ? 'C'
          : (['A','B','C'])[rng() % 3];
  let code;
  if (s === 'B') code = emitStrategyB(blocks, entryId, exitId, retType, rng, hoistedDecls);
  else if (s === 'C') code = emitStrategyC(blocks, entryId, exitId, retType, rng, hoistedDecls);
  else code = emitA(blocks, entryId, exitId, retType, rng, hoistedDecls);
  return { code, strategy: s };
}

module.exports = { emitMulti, emitMultiTagged, emitStrategyB, emitStrategyC };
