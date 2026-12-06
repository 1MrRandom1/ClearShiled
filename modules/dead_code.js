'use strict';
// ── DEAD LOCAL VARIABLE INJECTION ───────────────────────────────────────────
// Injects volatile dead-variable blocks at the start of function bodies.
// These look like hash/checksum/init preambles to a reverse engineer but
// produce no observable side-effects.
//
// What this defeats:
//   - Function-preamble heuristics in Ghidra/IDA that identify purpose from
//     the first few instructions.
//   - Automated classification via function-entry patterns.
//
// All variables are discarded with (void) so GCC/Clang can't warn about them.
// Declared volatile to survive -O0 without being DCE'd.

const { rs, rng } = require('./utils');

// Generate a single dead volatile variable block (multi-line, indented 2 spaces)
function genDeadVarBlock() {
  const v  = rs();
  const k1 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const k2 = (rng() >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const sh = 1 + (rng() % 11);  // 1..11
  const sr = 32 - sh;
  switch (rng() % 5) {
    case 0: // rotate-XOR pattern (looks like PRNG step)
      return [
        `  volatile unsigned int ${v} = 0x${k1}U;`,
        `  ${v} = (${v} << ${sh}) | (${v} >> ${sr});`,
        `  ${v} ^= 0x${k2}U;`,
        `  (void)${v};`,
      ].join('\n');
    case 1: // multiply-xorshift (looks like hash init)
      return [
        `  volatile unsigned int ${v} = 0x${k1}U * 2654435761U;`,
        `  ${v} ^= ${v} >> ${sh};`,
        `  ${v} += 0x${k2}U;`,
        `  (void)${v};`,
      ].join('\n');
    case 2: // CRC-like (looks like checksum)
      return [
        `  volatile unsigned int ${v} = 0x${k1}U;`,
        `  ${v} ^= (${v} >> 16); ${v} *= 0x45D9F3BU;`,
        `  ${v} ^= (${v} >> 16);`,
        `  (void)(${v} ^ 0x${k2}U);`,
      ].join('\n');
    case 3: // counter with modular step (looks like state machine)
      return [
        `  volatile unsigned int ${v} = 0x${k1}U;`,
        `  while (${v} & 0x${k2}U) ${v} = (${v} * 1103515245U + 12345U) & 0x7FFFFFFFU;`,
        `  (void)${v};`,
      ].join('\n');
    default: // double-negation ADD (looks like two's complement check)
      return [
        `  volatile int ${v} = (int)0x${k1}U;`,
        `  ${v} = -(-${v}) + (int)(0x${k2}U & 0U);`,
        `  (void)${v};`,
      ].join('\n');
  }
}

// Inject dead variable preamble into each function body.
// density: fraction of functions to get the injection.
function injectDeadLocals(src, density = 0.7) {
  const { findFunctions } = require('./utils');
  const fns = findFunctions(src);
  // Sort descending so slice offsets remain valid after each edit.
  [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
    if ((rng() / 0x100000000) > density) return;
    const count = 1 + (rng() % 2);  // 1-2 dead blocks per function
    let preamble = '\n';
    for (let i = 0; i < count; i++) preamble += genDeadVarBlock() + '\n';
    src = src.slice(0, fn.start) +
          fn.sig + ' {' +
          preamble +
          fn.body +
          '\n}\n' +
          src.slice(fn.end + 1);
  });
  return src;
}

module.exports = { injectDeadLocals };
