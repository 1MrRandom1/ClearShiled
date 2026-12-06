'use strict';
// Emitter — converts an array of BasicBlocks into the flattened C source text.
// Uses a SPLIT state variable: two 32-bit unsigned ints XOR'd together hold
// the actual 32-bit state.  Defeats single-variable deflat tools.

const { newStateId } = require('./builder');

function parseId(id) {
  // "0xABCD1234U" → number (handle sign-bit correctly)
  return parseInt(id.replace(/^0x/, '').replace(/U$/, ''), 16) >>> 0;
}

/**
 * @param {import('./block').BasicBlock[]} blocks
 * @param {string}  entryId
 * @param {string}  exitId
 * @param {string}  retType
 * @param {Function} rng
 * @param {string[]} hoistedDecls
 * @returns {string}
 */
function emit(blocks, entryId, exitId, retType, rng, hoistedDecls) {
  const isVoid = /\bvoid\b/.test(retType) && !/\*/.test(retType);

  // Split state uses two 32-bit values whose XOR is the real state.
  // A volatile mask (always 0 at runtime) is XOR-ed into every state constant
  // so symbolic-execution tools see volatile-dependent values and cannot
  // constant-fold the state machine transitions.
  const svLo   = '_svlo' + (rng() >>> 0).toString(16).slice(-3);
  const svHi   = '_svhi' + (rng() >>> 0).toString(16).slice(-3);
  const svMsk  = '_smk'  + (rng() >>> 0).toString(16).slice(-4);
  const rvName = '_rv'   + (rng() >>> 0).toString(16).slice(-4);

  function splitInit(id) {
    const loVal = rng() >>> 0;
    const hiVal = (loVal ^ parseId(id)) >>> 0;
    return {
      loDecl: `  unsigned int ${svLo} = 0x${loVal.toString(16).toUpperCase()}U ^ ${svMsk};`,
      hiDecl: `  unsigned int ${svHi} = 0x${hiVal.toString(16).toUpperCase()}U ^ ${svMsk};`,
      read:   `(${svLo} ^ ${svHi})`,
    };
  }

  function splitTransition(id) {
    const loVal = rng() >>> 0;
    const hiVal = (loVal ^ parseId(id)) >>> 0;
    return `${svLo} = 0x${loVal.toString(16).toUpperCase()}U ^ ${svMsk}; ` +
           `${svHi} = 0x${hiVal.toString(16).toUpperCase()}U ^ ${svMsk};`;
  }

  const { loDecl, hiDecl, read } = splitInit(entryId);

  const lines = [];

  // Hoisted variable declarations
  if (hoistedDecls && hoistedDecls.length > 0) {
    for (const d of hoistedDecls) lines.push(`  ${d}`);
  }

  lines.push(`  volatile unsigned ${svMsk} = 0U;`);
  lines.push(loDecl);
  lines.push(hiDecl);

  if (!isVoid) {
    lines.push(`  ${retType.trim()} ${rvName} = (${retType.trim()})0;`);
  }

  lines.push(`  while (1) {`);
  lines.push(`    switch (${read}) {`);

  for (const b of blocks) {
    lines.push(`      case ${b.id}: {`);
    for (const s of b.stmts) {
      lines.push(`        ${s}`);
    }

    if (b.isRet) {
      if (isVoid) {
        lines.push(`        { ${splitTransition(exitId)} break; }`);
      } else {
        const rv = b.retV !== '' ? b.retV : '0';
        lines.push(`        ${rvName} = (${retType.trim()})(${rv});`);
        lines.push(`        { ${splitTransition(exitId)} break; }`);
      }
    } else if (b.cond) {
      const thenTrans = splitTransition(b.yes);
      const elseTrans = splitTransition(b.no);
      lines.push(`        if (${b.cond}) { ${thenTrans} } else { ${elseTrans} }`);
      lines.push(`        break;`);
    } else if (b.next) {
      lines.push(`        { ${splitTransition(b.next)} break; }`);
    } else {
      lines.push(`        { ${splitTransition(exitId)} break; }`);
    }

    lines.push(`      }`);
  }

  // Inject 1-2 unreachable fake case blocks. Their IDs are random values never
  // assigned to the state variable, so they are dead code — but static CFG
  // analysis tools that build from the switch see them as valid paths.
  const fakeCount = 1 + (rng() % 2);
  for (let _f = 0; _f < fakeCount; _f++) {
    const fakeId = newStateId(rng);
    const fv  = '_fk' + (rng() >>> 0).toString(16).slice(-4);
    const fv2 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const fv3 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const target = blocks.length > 0 ? blocks[rng() % blocks.length].id : exitId;
    lines.push(`      case ${fakeId}: {`);
    lines.push(`        volatile unsigned ${fv} = 0x${fv2}U;`);
    lines.push(`        ${fv} ^= (${fv} << 3) | (${fv} >> 29);`);
    lines.push(`        ${fv} += 0x${fv3}U;`);
    lines.push(`        (void)${fv};`);
    lines.push(`        { ${splitTransition(target)} break; }`);
    lines.push(`      }`);
  }

  lines.push(`      case ${exitId}: default: {`);
  if (isVoid) {
    lines.push(`        return;`);
  } else {
    lines.push(`        return ${rvName};`);
  }
  lines.push(`      }`);
  lines.push(`    }`);
  lines.push(`  }`);

  return lines.join('\n');
}

module.exports = { emit };
