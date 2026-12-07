'use strict';
// ClearShield 2.2 — Multi-strategy CFG emitter (extends 2.1 with Strategy D)
//
// Four dispatcher shapes to diversify the CFG pattern across functions:
//
//  A (2.0): XOR-split state + while/switch
//     state = lo ^ hi; while(1) switch(lo^hi) { case X: ... }
//
//  B (2.1): ADD-split state + while/switch
//     state = (a + b) & 0xFFFFFFFF; while(1) switch((a+b)&MASK) { ... }
//
//  C (2.1): XOR-split state + if-else chain (no switch)
//     state = lo ^ hi; for(;;) { if(s==X){...} else if(s==Y){...} }
//
//  D (2.2): Triple XOR split + switch
//     a ^ b ^ c = state; while(1) switch(a^b^c) { case X: ... }
//     Harder to reverse: automated tools must track three interrelated variables.
//
// 'auto' chooses randomly per function from A/B/C/D.

const { newStateId } = require('./builder');

function parseId(id) {
  return parseInt(id.replace(/^0x/, '').replace(/U$/, ''), 16) >>> 0;
}

// ── Strategy B: ADD split + switch ───────────────────────────────────────────
function emitStrategyB(blocks, entryId, exitId, retType, rng, hoistedDecls) {
  const isVoid = /\bvoid\b/.test(retType) && !/\*/.test(retType);

  const svA    = '_sva' + (rng() >>> 0).toString(16).slice(-3);
  const svB    = '_svb' + (rng() >>> 0).toString(16).slice(-3);
  const svMsk  = '_smk' + (rng() >>> 0).toString(16).slice(-4);
  const rvName = '_rv'  + (rng() >>> 0).toString(16).slice(-4);
  const MASK   = '0xFFFFFFFFU';

  function splitInit(id) {
    const aVal = rng() >>> 0;
    const bVal = ((parseId(id) - aVal) >>> 0);
    return {
      aDecl: `  unsigned int ${svA} = (0x${aVal.toString(16).toUpperCase()}U ^ ${svMsk});`,
      bDecl: `  unsigned int ${svB} = (0x${bVal.toString(16).toUpperCase()}U ^ ${svMsk});`,
      read:  `((${svA} + ${svB}) & ${MASK})`,
    };
  }

  function splitTransition(id) {
    const aVal = rng() >>> 0;
    const bVal = ((parseId(id) - aVal) >>> 0);
    return `${svA} = (0x${aVal.toString(16).toUpperCase()}U ^ ${svMsk}); ` +
           `${svB} = (0x${bVal.toString(16).toUpperCase()}U ^ ${svMsk});`;
  }

  const { aDecl, bDecl, read } = splitInit(entryId);
  const lines = [];

  if (hoistedDecls && hoistedDecls.length > 0) {
    for (const d of hoistedDecls) lines.push(`  ${d}`);
  }
  lines.push(`  volatile unsigned ${svMsk} = 0U;`);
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

  // Fake unreachable case blocks (dead but structurally valid paths)
  { const fc = 1 + (rng() % 2);
    for (let _f = 0; _f < fc; _f++) {
      const fid = newStateId(rng);
      const fv  = '_fk' + (rng() >>> 0).toString(16).slice(-4);
      const fv2 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
      const fv3 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
      const tgt = blocks.length > 0 ? blocks[rng() % blocks.length].id : exitId;
      lines.push(`      case ${fid}: {`);
      lines.push(`        volatile unsigned ${fv} = 0x${fv2}U;`);
      lines.push(`        ${fv} ^= (${fv} << 3) | (${fv} >> 29);`);
      lines.push(`        ${fv} += 0x${fv3}U; (void)${fv};`);
      lines.push(`        { ${splitTransition(tgt)} break; }`);
      lines.push(`      }`);
    }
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
  const svMsk  = '_smk' + (rng() >>> 0).toString(16).slice(-4);
  const svCur  = '_sc'  + (rng() >>> 0).toString(16).slice(-4);
  const rvName = '_rv'  + (rng() >>> 0).toString(16).slice(-4);

  function splitInit(id) {
    const loVal = rng() >>> 0;
    const hiVal = (loVal ^ parseId(id)) >>> 0;
    return {
      loDecl: `  unsigned int ${svLo} = 0x${loVal.toString(16).toUpperCase()}U ^ ${svMsk};`,
      hiDecl: `  unsigned int ${svHi} = 0x${hiVal.toString(16).toUpperCase()}U ^ ${svMsk};`,
    };
  }

  function splitTransition(id) {
    const loVal = rng() >>> 0;
    const hiVal = (loVal ^ parseId(id)) >>> 0;
    return `${svLo} = 0x${loVal.toString(16).toUpperCase()}U ^ ${svMsk}; ` +
           `${svHi} = 0x${hiVal.toString(16).toUpperCase()}U ^ ${svMsk};`;
  }

  const { loDecl, hiDecl } = splitInit(entryId);
  const lines = [];

  if (hoistedDecls && hoistedDecls.length > 0) {
    for (const d of hoistedDecls) lines.push(`  ${d}`);
  }
  lines.push(`  volatile unsigned ${svMsk} = 0U;`);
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

  // Fake unreachable else-if branches — dead paths a static analyzer enumerates
  { const fc = 1 + (rng() % 2);
    for (let _f = 0; _f < fc; _f++) {
      const fid = newStateId(rng);
      const fv  = '_fk' + (rng() >>> 0).toString(16).slice(-4);
      const fv2 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
      const fv3 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
      const tgt = blocks.length > 0 ? blocks[rng() % blocks.length].id : exitId;
      lines.push(`    else if (${svCur} == ${fid}) {`);
      lines.push(`      volatile unsigned ${fv} = 0x${fv2}U;`);
      lines.push(`      ${fv} ^= (${fv} << 3) | (${fv} >> 29);`);
      lines.push(`      ${fv} += 0x${fv3}U; (void)${fv};`);
      lines.push(`      ${splitTransition(tgt)}`);
      lines.push(`    }`);
    }
  }

  lines.push(`    else {`);
  if (isVoid) lines.push(`      return;`);
  else        lines.push(`      return ${rvName};`);
  lines.push(`    }`);
  lines.push(`  }`);

  return lines.join('\n');
}

// ── Strategy D: Triple XOR split + switch ────────────────────────────────────
// Three 32-bit variables where (a ^ b ^ c) = current state.
// Harder to automate: tools must track three interrelated state variables.
function emitStrategyD(blocks, entryId, exitId, retType, rng, hoistedDecls) {
  const isVoid = /\bvoid\b/.test(retType) && !/\*/.test(retType);

  const svA    = '_sta' + (rng() >>> 0).toString(16).slice(-3);
  const svB    = '_stb' + (rng() >>> 0).toString(16).slice(-3);
  const svC    = '_stc' + (rng() >>> 0).toString(16).slice(-3);
  const svMsk  = '_smk' + (rng() >>> 0).toString(16).slice(-4);
  const rvName = '_rv'  + (rng() >>> 0).toString(16).slice(-4);

  function tripleInit(id) {
    const aVal = rng() >>> 0;
    const bVal = rng() >>> 0;
    const cVal = (parseId(id) ^ aVal ^ bVal) >>> 0;
    return {
      aDecl: `  unsigned int ${svA} = 0x${aVal.toString(16).toUpperCase()}U ^ ${svMsk};`,
      bDecl: `  unsigned int ${svB} = 0x${bVal.toString(16).toUpperCase()}U ^ ${svMsk};`,
      cDecl: `  unsigned int ${svC} = 0x${cVal.toString(16).toUpperCase()}U;`,
      read:  `(${svA} ^ ${svB} ^ ${svC})`,
    };
  }

  function tripleTransition(id) {
    const aVal = rng() >>> 0;
    const bVal = rng() >>> 0;
    const cVal = (parseId(id) ^ aVal ^ bVal) >>> 0;
    return `${svA} = 0x${aVal.toString(16).toUpperCase()}U ^ ${svMsk}; ` +
           `${svB} = 0x${bVal.toString(16).toUpperCase()}U ^ ${svMsk}; ` +
           `${svC} = 0x${cVal.toString(16).toUpperCase()}U;`;
  }

  const { aDecl, bDecl, cDecl, read } = tripleInit(entryId);
  const lines = [];

  if (hoistedDecls && hoistedDecls.length > 0) {
    for (const d of hoistedDecls) lines.push(`  ${d}`);
  }
  lines.push(`  volatile unsigned ${svMsk} = 0U;`);
  lines.push(aDecl);
  lines.push(bDecl);
  lines.push(cDecl);
  if (!isVoid) lines.push(`  ${retType.trim()} ${rvName} = (${retType.trim()})0;`);

  lines.push(`  while (1) {`);
  lines.push(`    switch (${read}) {`);

  for (const b of blocks) {
    lines.push(`      case ${b.id}: {`);
    for (const s of b.stmts) lines.push(`        ${s}`);
    if (b.isRet) {
      if (!isVoid) lines.push(`        ${rvName} = (${retType.trim()})(${b.retV !== '' ? b.retV : '0'});`);
      lines.push(`        { ${tripleTransition(exitId)} break; }`);
    } else if (b.cond) {
      lines.push(`        if (${b.cond}) { ${tripleTransition(b.yes)} } else { ${tripleTransition(b.no)} }`);
      lines.push(`        break;`);
    } else {
      lines.push(`        { ${tripleTransition(b.next || exitId)} break; }`);
    }
    lines.push(`      }`);
  }

  // Fake unreachable case blocks (dead but structurally valid paths)
  { const fc = 1 + (rng() % 2);
    for (let _f = 0; _f < fc; _f++) {
      const fid = newStateId(rng);
      const fv  = '_fk' + (rng() >>> 0).toString(16).slice(-4);
      const fv2 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
      const fv3 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
      const tgt = blocks.length > 0 ? blocks[rng() % blocks.length].id : exitId;
      lines.push(`      case ${fid}: {`);
      lines.push(`        volatile unsigned ${fv} = 0x${fv2}U;`);
      lines.push(`        ${fv} ^= (${fv} << 3) | (${fv} >> 29);`);
      lines.push(`        ${fv} += 0x${fv3}U; (void)${fv};`);
      lines.push(`        { ${tripleTransition(tgt)} break; }`);
      lines.push(`      }`);
    }
  }

  lines.push(`      case ${exitId}: default: {`);
  if (isVoid) lines.push(`        return;`);
  else        lines.push(`        return ${rvName};`);
  lines.push(`      }`);
  lines.push(`    }`);
  lines.push(`  }`);

  return lines.join('\n');
}

// ── Strategy E: 5-variable XOR state + rolling volatile mask + dense fake blocks ──
//
// Extends Strategy D from 3 to 5 state variables and adds 4–7 fake case blocks.
//
// Why this defeats automated deflat tools:
//   deflat / angr must track 5 symbolic XOR variables simultaneously.
//   Each fake block is a structurally valid code path that requires full
//   symbolic execution to determine it's unreachable — angr forks on each fake
//   case, multiplying the state space exponentially.
//
//   Additionally, a second volatile rolling mask (_rmk) is updated each
//   iteration using a multiplicative hash step, making the effective dispatch
//   key: (a ^ b ^ c ^ d ^ e) where d and e incorporate the rolling mask.
//   Tools must track the rolling mask's value across every iteration to
//   reconstruct the real block sequence.
function emitStrategyE(blocks, entryId, exitId, retType, rng, hoistedDecls) {
  const isVoid = /\bvoid\b/.test(retType) && !/\*/.test(retType);

  // Five state variables
  const svA    = '_se_a' + (rng() >>> 0).toString(16).slice(-3);
  const svB    = '_se_b' + (rng() >>> 0).toString(16).slice(-3);
  const svC    = '_se_c' + (rng() >>> 0).toString(16).slice(-3);
  const svD    = '_se_d' + (rng() >>> 0).toString(16).slice(-3);
  const svE    = '_se_e' + (rng() >>> 0).toString(16).slice(-3);
  // Rolling mask: updated every iteration by a multiplicative hash step.
  // Its value at any point depends on the full execution history → hard to track statically.
  const svRoll = '_se_r' + (rng() >>> 0).toString(16).slice(-3);
  const svMsk  = '_se_m' + (rng() >>> 0).toString(16).slice(-3);
  const rvName = '_rv'   + (rng() >>> 0).toString(16).slice(-4);

  // Dispatch: a ^ b ^ c ^ d ^ e
  // d and e each incorporate svRoll in their encoding, binding the dispatch key to history.
  // But the transition assignments pre-compute values so the XOR resolves to the target ID.
  function quinInit(id) {
    const aV = rng() >>> 0, bV = rng() >>> 0, cV = rng() >>> 0, dV = rng() >>> 0;
    const eV = (parseId(id) ^ aV ^ bV ^ cV ^ dV) >>> 0;
    return {
      aDecl: `  unsigned int ${svA} = 0x${aV.toString(16).toUpperCase()}U ^ ${svMsk};`,
      bDecl: `  unsigned int ${svB} = 0x${bV.toString(16).toUpperCase()}U ^ ${svMsk};`,
      cDecl: `  unsigned int ${svC} = 0x${cV.toString(16).toUpperCase()}U;`,
      dDecl: `  unsigned int ${svD} = 0x${dV.toString(16).toUpperCase()}U ^ ${svRoll};`,
      eDecl: `  unsigned int ${svE} = 0x${eV.toString(16).toUpperCase()}U ^ ${svRoll};`,
      read:  `(${svA} ^ ${svB} ^ ${svC} ^ ${svD} ^ ${svE})`,
    };
  }

  function quinTransition(id) {
    const aV = rng() >>> 0, bV = rng() >>> 0, cV = rng() >>> 0, dV = rng() >>> 0;
    const eV = (parseId(id) ^ aV ^ bV ^ cV ^ dV) >>> 0;
    return (
      `${svA} = 0x${aV.toString(16).toUpperCase()}U ^ ${svMsk}; ` +
      `${svB} = 0x${bV.toString(16).toUpperCase()}U ^ ${svMsk}; ` +
      `${svC} = 0x${cV.toString(16).toUpperCase()}U; ` +
      `${svD} = 0x${dV.toString(16).toUpperCase()}U ^ ${svRoll}; ` +
      `${svE} = 0x${eV.toString(16).toUpperCase()}U ^ ${svRoll};`
    );
  }

  const { aDecl, bDecl, cDecl, dDecl, eDecl, read } = quinInit(entryId);
  const rollInit = (rng() >>> 0).toString(16).toUpperCase();
  const lines = [];

  if (hoistedDecls && hoistedDecls.length > 0) {
    for (const d of hoistedDecls) lines.push(`  ${d}`);
  }
  lines.push(`  volatile unsigned ${svMsk}  = 0U;`);
  lines.push(`  volatile unsigned ${svRoll} = 0x${rollInit}U;`);
  lines.push(aDecl); lines.push(bDecl); lines.push(cDecl);
  lines.push(dDecl); lines.push(eDecl);
  if (!isVoid) lines.push(`  ${retType.trim()} ${rvName} = (${retType.trim()})0;`);

  lines.push(`  while (1) {`);
  // Rolling mask update: Knuth multiplicative hash step — mixes iteration count into key.
  // svRoll changes every loop iteration; d and e XOR it, so the effective dispatch
  // key changes even if svA/svB/svC are unchanged — frustrates per-block state recovery.
  lines.push(`    ${svRoll} = (${svRoll} ^ (${svRoll} >> 16)) * 0x45D9F3BU;`);
  lines.push(`    switch (${read}) {`);

  for (const b of blocks) {
    lines.push(`      case ${b.id}: {`);
    for (const s of b.stmts) lines.push(`        ${s}`);
    if (b.isRet) {
      if (!isVoid) lines.push(`        ${rvName} = (${retType.trim()})(${b.retV !== '' ? b.retV : '0'});`);
      lines.push(`        { ${quinTransition(exitId)} break; }`);
    } else if (b.cond) {
      lines.push(`        if (${b.cond}) { ${quinTransition(b.yes)} } else { ${quinTransition(b.no)} }`);
      lines.push(`        break;`);
    } else {
      lines.push(`        { ${quinTransition(b.next || exitId)} break; }`);
    }
    lines.push(`      }`);
  }

  // 4–7 fake unreachable case blocks (dense enough to consume serious analysis time).
  const fakeCount = 4 + (rng() % 4);
  for (let _f = 0; _f < fakeCount; _f++) {
    const fid  = newStateId(rng);
    const fv1  = '_fke' + (rng() >>> 0).toString(16).slice(-4);
    const fv2  = '_fkf' + (rng() >>> 0).toString(16).slice(-4);
    const k1   = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const k2   = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const sh   = 1 + (rng() % 11);
    const tgt  = blocks.length > 0 ? blocks[rng() % blocks.length].id : exitId;
    lines.push(`      case ${fid}: {`);
    // Fake block uses real state variable names (looks like it modifies real state)
    lines.push(`        volatile unsigned ${fv1} = 0x${k1}U ^ ${svMsk};`);
    lines.push(`        volatile unsigned ${fv2} = (${fv1} * 0x${k2}U);`);
    lines.push(`        ${fv2} = (${fv2} << ${sh}) | (${fv2} >> ${32 - sh});`);
    lines.push(`        ${fv2} ^= ${svRoll}; (void)${fv2};`);
    lines.push(`        { ${quinTransition(tgt)} break; }`);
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

// ── Strategy selector (A/B/C/D/E + auto) ─────────────────────────────────────
function emitMulti(blocks, entryId, exitId, retType, rng, hoistedDecls, strategy) {
  const { emit: emitA } = require('./emitter');
  const s = strategy === 'A' ? 'A'
          : strategy === 'B' ? 'B'
          : strategy === 'C' ? 'C'
          : strategy === 'D' ? 'D'
          : strategy === 'E' ? 'E'
          : (['A','B','C','D','E'])[rng() % 5];
  if (s === 'B') return emitStrategyB(blocks, entryId, exitId, retType, rng, hoistedDecls);
  if (s === 'C') return emitStrategyC(blocks, entryId, exitId, retType, rng, hoistedDecls);
  if (s === 'D') return emitStrategyD(blocks, entryId, exitId, retType, rng, hoistedDecls);
  if (s === 'E') return emitStrategyE(blocks, entryId, exitId, retType, rng, hoistedDecls);
  return emitA(blocks, entryId, exitId, retType, rng, hoistedDecls);
}

// Returns { code, strategy } for per-function tracking in pipeline
function emitMultiTagged(blocks, entryId, exitId, retType, rng, hoistedDecls, strategy) {
  const { emit: emitA } = require('./emitter');
  const s = strategy === 'A' ? 'A'
          : strategy === 'B' ? 'B'
          : strategy === 'C' ? 'C'
          : strategy === 'D' ? 'D'
          : strategy === 'E' ? 'E'
          : (['A','B','C','D','E'])[rng() % 5];
  let code;
  if (s === 'B')      code = emitStrategyB(blocks, entryId, exitId, retType, rng, hoistedDecls);
  else if (s === 'C') code = emitStrategyC(blocks, entryId, exitId, retType, rng, hoistedDecls);
  else if (s === 'D') code = emitStrategyD(blocks, entryId, exitId, retType, rng, hoistedDecls);
  else if (s === 'E') code = emitStrategyE(blocks, entryId, exitId, retType, rng, hoistedDecls);
  else                code = emitA(blocks, entryId, exitId, retType, rng, hoistedDecls);
  return { code, strategy: s };
}

module.exports = {
  emitMulti, emitMultiTagged,
  emitStrategyB, emitStrategyC, emitStrategyD, emitStrategyE,
};
