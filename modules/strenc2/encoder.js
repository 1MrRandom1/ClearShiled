'use strict';
// String encoder: encrypts bytes and generates a static C decode function.
// The decoder uses a static buffer and a one-shot flag so the string is
// decoded only on first access — compatible with both GCC and MSVC.

const { rng } = require('../utils');

// Encrypt plaintext bytes given a base key and optional rolling twist.
// degree=1: key[i] = baseKey
// degree=2: key[i] = baseKey ^ ((i * twist) & 0xFF)
function encryptBytes(plainBytes, baseKey, degree, twist) {
  return plainBytes.map((b, i) => {
    const k = (degree >= 2 && twist)
      ? ((baseKey ^ ((i * twist) & 0xFF)) & 0xFF)
      : (baseKey & 0xFF);
    return (b ^ k) & 0xFF;
  });
}

// Generate a static C decode function for the given plain bytes.
// Returns { fnName: string, decl: string }.
//
// Generated function signature: static char *fnName(void)
// It decodes the bytes into a static buffer on first call and returns
// a pointer to it.  The caller MUST NOT free the returned pointer.
function genDecoder(id, plainBytes, baseKey, degree = 1) {
  const N = plainBytes.length;
  const twist = (degree >= 2) ? ((rng() % 29) | 1) : 0; // random odd 1..29
  const encBytes = encryptBytes(plainBytes, baseKey, degree, twist);

  const fnName = `_cs_dec${id}`;
  const encArr = `_e${id}`;
  const bufArr = `_b${id}`;
  const doneV  = `_d${id}`;
  const loopI  = `_i${id}`;

  const encLit = encBytes.join(', ');
  const keyHex = `0x${(baseKey & 0xFF).toString(16).toUpperCase()}U`;

  const lines = [
    `static char *${fnName}(void) {`,
    `  static const unsigned char ${encArr}[${N}] = {${encLit}};`,
    `  static char ${bufArr}[${N + 1}];`,
    `  static volatile int ${doneV} = 0;`,
    `  if (!${doneV}) {`,
    `    int ${loopI};`,
    `    for (${loopI} = 0; ${loopI} < ${N}; ${loopI}++) {`,
  ];

  if (degree >= 2 && twist) {
    const twistHex = `0x${twist.toString(16).toUpperCase()}U`;
    lines.push(`      ${bufArr}[${loopI}] = (char)((unsigned char)(${encArr}[${loopI}] ^ (unsigned char)(${keyHex} ^ (unsigned char)((${loopI} * ${twistHex}) & 0xFFU))));`);
  } else {
    lines.push(`      ${bufArr}[${loopI}] = (char)((unsigned char)(${encArr}[${loopI}] ^ ${keyHex}));`);
  }

  lines.push(`    }`);
  lines.push(`    ${bufArr}[${N}] = 0;`);
  lines.push(`    ${doneV} = 1;`);
  lines.push(`  }`);
  lines.push(`  return ${bufArr};`);
  lines.push(`}`);

  return { fnName, decl: lines.join('\n') };
}

module.exports = { genDecoder, encryptBytes };
