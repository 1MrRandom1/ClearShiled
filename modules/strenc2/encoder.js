'use strict';
// String encoder: encrypts bytes and generates a static C decode function.
// ClearShield 2.1 adds encoding scheme selection:
//   scheme=1 (original): XOR with optional rolling key
//   scheme=2 (new):      XOR then ADD-rotate — key[i] = (baseKey + i*twist) & 0xFF
//                        decode: b XOR ((key - i*twist) & 0xFF)
//   scheme=3 (new):      Two-layer: XOR key1 then XOR with per-byte key derived
//                        from byte index via scheme: k = (key1 ^ (i*twist)) & 0xFF
//                        then ADD key2 (additive layer) → stored = (plain ^ k) + key2
//                        decode: b = ((stored - key2) ^ k)
//
// All schemes use a one-shot static buffer; the caller MUST NOT free the pointer.

const { rng } = require('../utils');

// 2.2: Derive a content-based key contribution from string bytes.
// XOR-ed with rng() output so each string gets a key tied to its content
// even if the PRNG state is the same across builds.
function contentHash(bytes) {
  let h = 0x811c9dc5 >>> 0;
  for (const b of bytes) {
    h = Math.imul(h ^ b, 0x01000193) >>> 0;
  }
  return h & 0xFF;
}

function encryptBytes(plainBytes, baseKey, degree, twist) {
  return plainBytes.map((b, i) => {
    const k = (degree >= 2 && twist)
      ? ((baseKey ^ ((i * twist) & 0xFF)) & 0xFF)
      : (baseKey & 0xFF);
    return (b ^ k) & 0xFF;
  });
}

// scheme=2: key[i] = (baseKey + i*twist) & 0xFF — additive roll
function encryptScheme2(plainBytes, baseKey, twist) {
  return plainBytes.map((b, i) => {
    const k = ((baseKey + i * twist) & 0xFF);
    return (b ^ k) & 0xFF;
  });
}

// scheme=3: two-layer — XOR with rolling key THEN subtract additive constant
function encryptScheme3(plainBytes, baseKey, twist, addKey) {
  return plainBytes.map((b, i) => {
    const k = (baseKey ^ ((i * twist) & 0xFF)) & 0xFF;
    return ((b ^ k) - addKey) & 0xFF;
  });
}

// Generate a static C decode function.
// degree: 1 = plain XOR; 2 = additive-roll XOR (scheme 2); 3 = two-layer (scheme 3)
function genDecoder(id, plainBytes, baseKey, degree = 1) {
  // 2.2: mix content hash into baseKey for per-string key diversification
  baseKey = (baseKey ^ contentHash(plainBytes)) & 0xFF;
  if (baseKey === 0) baseKey = 0x37; // avoid all-zero key
  const N     = plainBytes.length;
  const twist = ((rng() % 29) | 1);  // random odd 1..29
  const fnName = `_cs_dec${id}`;
  const encArr = `_e${id}`;
  const bufArr = `_b${id}`;
  const doneV  = `_d${id}`;
  const loopI  = `_i${id}`;

  let encBytes, decLine;
  const keyHex   = `0x${(baseKey & 0xFF).toString(16).toUpperCase()}U`;
  const twistHex = `0x${twist.toString(16).toUpperCase()}U`;

  if (degree >= 3) {
    // Scheme 3: two-layer — XOR rolling key THEN ADD additive constant
    const addKey = (rng() & 0xFF);
    const addHex = `0x${addKey.toString(16).toUpperCase()}U`;
    encBytes = encryptScheme3(plainBytes, baseKey & 0xFF, twist, addKey);
    // decode: b = ((stored + addKey) ^ (baseKey ^ (i*twist))) & 0xFF
    decLine = `${bufArr}[${loopI}] = (char)((unsigned char)(((unsigned char)(${encArr}[${loopI}]) + ${addHex}) ^ (unsigned char)(${keyHex} ^ (unsigned char)((${loopI} * ${twistHex}) & 0xFFU))));`;
  } else if (degree >= 2) {
    // Scheme 2: additive-roll key
    encBytes = encryptScheme2(plainBytes, baseKey & 0xFF, twist);
    // decode: b = stored ^ ((baseKey + i*twist) & 0xFF)
    decLine = `${bufArr}[${loopI}] = (char)((unsigned char)(${encArr}[${loopI}] ^ (unsigned char)((${keyHex} + (unsigned char)(${loopI} * ${twistHex})) & 0xFFU)));`;
  } else {
    // Scheme 1: simple XOR key
    encBytes = encryptBytes(plainBytes, baseKey & 0xFF, 1, 0);
    decLine = `${bufArr}[${loopI}] = (char)((unsigned char)(${encArr}[${loopI}] ^ ${keyHex}));`;
  }

  const encLit = encBytes.join(', ');
  // Three loop shapes chosen at random — prevents single-pattern matching
  // of the decoder structure by automated de-obfuscation tools.
  const loopShape = rng() % 3;
  let loopLines;
  if (loopShape === 1) {
    // while-loop variant
    loopLines = [
      `    int ${loopI} = 0;`,
      `    while (${loopI} < ${N}) {`,
      `      ${decLine}`,
      `      ${loopI}++;`,
      `    }`,
    ];
  } else if (loopShape === 2 && N > 0) {
    // do-while variant (safe: N > 0 always for encrypted strings)
    loopLines = [
      `    int ${loopI} = 0;`,
      `    do {`,
      `      ${decLine}`,
      `      ${loopI}++;`,
      `    } while (${loopI} < ${N});`,
    ];
  } else {
    // classic for-loop (default / fallback)
    loopLines = [
      `    int ${loopI};`,
      `    for (${loopI} = 0; ${loopI} < ${N}; ${loopI}++) {`,
      `      ${decLine}`,
      `    }`,
    ];
  }
  const lines = [
    `static char *${fnName}(void) {`,
    `  static const unsigned char ${encArr}[${N}] = {${encLit}};`,
    `  static char ${bufArr}[${N + 1}];`,
    `  static volatile int ${doneV} = 0;`,
    `  if (!${doneV}) {`,
    ...loopLines,
    `    ${bufArr}[${N}] = 0;`,
    `    ${doneV} = 1;`,
    `  }`,
    `  return ${bufArr};`,
    `}`,
  ];

  return { fnName, decl: lines.join('\n') };
}

module.exports = { genDecoder, encryptBytes, encryptScheme2, encryptScheme3 };
