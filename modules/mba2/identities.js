'use strict';
// MBA identity functions keyed by operator.
// All identities are cast to unsigned before arithmetic so they are
// free of signed-integer-overflow UB (C11 6.2.5p9: unsigned wraparound is
// well-defined).  The final (int) cast converts the bit pattern back to signed,
// matching the original signed result for all 2's-complement platforms.
//
// Identities (correct over Z/2^n for any n):
//   a + b  =  (a ^ b)  + (a & b) * 2
//   a - b  =  (a ^ ~b) + (a & ~b) * 2 + 1      [~b = -b-1 in two's complement]
//   a | b  =  (a ^ b)  + (a & b)                [addends have disjoint bits; no overflow]
//   a ^ b  =  (a + b)  - (a & b) * 2
//   a & b  =  (a + b)  - (a | b)
//
// References: Zhou, Main, Gu, Johnson 2007 "Information Hiding in Software
// with Mixed Boolean-Arithmetic Transforms"

function mbaSub(op, a, b) {
  switch (op) {
    // Unsigned casts prevent signed-overflow UB; (int) cast restores the signed type.
    case '+': return `(int)((unsigned)(${a}) ^ (unsigned)(${b})) + (int)(2u * ((unsigned)(${a}) & (unsigned)(${b})))`;
    case '-': return `(int)((unsigned)(${a}) ^ ~(unsigned)(${b})) + (int)(2u * ((unsigned)(${a}) & ~(unsigned)(${b}))) + 1`;
    // | identity: addends (a^b) and (a&b) have disjoint bits so their sum never overflows.
    case '|': return `((${a}) ^ (${b})) + ((${a}) & (${b}))`;
    case '^': return `(int)((unsigned)(${a}) + (unsigned)(${b})) - (int)(2u * ((unsigned)(${a}) & (unsigned)(${b})))`;
    case '&': return `(int)((unsigned)(${a}) + (unsigned)(${b})) - (int)((unsigned)(${a}) | (unsigned)(${b}))`;
    default:  return null;
  }
}

// Shift obfuscation: replace x<<n with an equivalent multiply by a constant.
// ">>" is intentionally NOT substituted: arithmetic right shift on signed integers
// is NOT equivalent to unsigned division — for negative values, (unsigned)(x)/factor
// gives the wrong result (e.g. -8>>1 = -4 but (unsigned)(-8)/2 = 2147483644).
// Only applied when the right operand is a small decimal constant 1..15.
function shiftSub(op, a, bText) {
  const n = parseInt(bText, 10);
  if (isNaN(n) || n < 1 || n > 15) return null;
  const factor = (1 << n) >>> 0;
  if (op === '<<') {
    return `((unsigned)(${a}) * 0x${factor.toString(16).toUpperCase()}U)`;
  }
  // '>>' not substituted — see comment above.
  return null;
}

const SUPPORTED_OPS = new Set(['+', '-', '|', '^', '&', '<<', '>>']);

module.exports = { mbaSub, shiftSub, SUPPORTED_OPS };
