'use strict';
// ── XOR STRING ENCRYPTION ────────────────────────────────────────────────────
// Stronger than byte-by-byte stack strings.
//
// stack_strings just moves string bytes off .rodata — a reverser can still
// read them in a memory dump or by watching the array fill up.
//
// XOR encryption stores ENCRYPTED bytes and decodes them at runtime:
//
//   "Hello"  →  static const char _enc[6] = { 72^K, 101^K, 108^K, 108^K, 111^K, 0^K };
//               (__extension__({
//                 static char _dec[6];
//                 static volatile int _done = 0;
//                 if (!_done) {
//                   for (int _i = 0; _i < 5; _i++) _dec[_i] = _enc[_i] ^ K;
//                   _dec[5] = 0;
//                   _done = 1;
//                 }
//                 _dec;
//               }))
//
// Key K is a random byte per string — different every run of the obfuscator.
//
// What this defeats:
//   - `strings` / hex editor searches (no printable sequence in binary)
//   - FLOSS static mode (no XOR loop with single-byte key to auto-detect)
//   - IDA/Ghidra string detection
//   - Memory dump analysis (must catch decode at runtime)
//
// What still defeats it:
//   - Frida / PIN tracing: hook the if(!_done) block at runtime
//   - FLOSS dynamic mode: runs the binary and watches output
//   - Multi-key extension: use a different key per byte (see degree param)
//
// degree=1  → single XOR key per string (fast, low complexity)
// degree=2  → rolling key: key[i] = base_key ^ (i * twist) (harder to auto-detect)
// ────────────────────────────────────────────────────────────────────────────

const { rs, rng } = require('./utils');

function parseEscapes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\' && i + 1 < str.length) {
      switch (str[i + 1]) {
        case 'n':  bytes.push(10);  i++; break;
        case 't':  bytes.push(9);   i++; break;
        case 'r':  bytes.push(13);  i++; break;
        case '0':  bytes.push(0);   i++; break;
        case '\\': bytes.push(92);  i++; break;
        case '"':  bytes.push(34);  i++; break;
        default:   bytes.push(str.charCodeAt(i)); break;
      }
    } else {
      bytes.push(str.charCodeAt(i));
    }
  }
  return bytes;
}

function xorStrings(src, degree = 1) {
  let count = 0;

  const result = src.replace(/"((?:[^"\\]|\\.)*)"/g, (match, str) => {
    if (str.includes('%') || str.length === 0) return match;

    count++;
    const bytes  = parseEscapes(str);
    const encArr = rs();
    const decArr = rs();
    const doneV  = rs();
    const loopI  = rs();
    const baseKey = rng() & 0xFF;
    const twist   = degree >= 2 ? (rng() & 0x1F) | 1 : 0;  // non-zero twist for rolling key
    const N = bytes.length;

    // Encrypt bytes
    const encBytes = bytes.map((b, i) => {
      const key = degree >= 2 ? (baseKey ^ ((i * twist) & 0xFF)) : baseKey;
      return (b ^ key) & 0xFF;
    });

    // Emit static encrypted array (at file scope, prepended)
    // We inline everything into the compound expression for simplicity
    const encLiteral = encBytes.map(b => b.toString()).join(', ');

    if (degree >= 2) {
      // Rolling key: each byte decoded with a different key
      return (
        `(__extension__({` +
        ` static const unsigned char ${encArr}[${N}] = {${encLiteral}};` +
        ` static char ${decArr}[${N + 1}];` +
        ` static volatile int ${doneV} = 0;` +
        ` if (!${doneV}) {` +
        ` for (int ${loopI} = 0; ${loopI} < ${N}; ${loopI}++)` +
        ` ${decArr}[${loopI}] = (char)(${encArr}[${loopI}] ^ (0x${baseKey.toString(16).toUpperCase()}U ^ ((${loopI} * 0x${twist.toString(16).toUpperCase()}U) & 0xFFU)));` +
        ` ${decArr}[${N}] = 0; ${doneV} = 1; }` +
        ` ${decArr}; }))`
      );
    } else {
      // Single key: one XOR key for all bytes
      return (
        `(__extension__({` +
        ` static const unsigned char ${encArr}[${N}] = {${encLiteral}};` +
        ` static char ${decArr}[${N + 1}];` +
        ` static volatile int ${doneV} = 0;` +
        ` if (!${doneV}) {` +
        ` for (int ${loopI} = 0; ${loopI} < ${N}; ${loopI}++)` +
        ` ${decArr}[${loopI}] = (char)(${encArr}[${loopI}] ^ 0x${baseKey.toString(16).toUpperCase()}U);` +
        ` ${decArr}[${N}] = 0; ${doneV} = 1; }` +
        ` ${decArr}; }))`
      );
    }
  });

  return { result, count };
}

module.exports = { xorStrings };
