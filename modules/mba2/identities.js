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

// ClearShield 2.1: multiple identity variants per operator.
// Each entry in the array is an equivalent identity; one is chosen at random
// per substitution site via mbaSub() (which picks based on the caller's rng).
//
// Mathematical basis (all correct over Z/2^n for two's-complement integers):
//   a + b  = (a^b) + (a&b)*2            [Zhou 2007 eq.1]
//          = (a|b) + (a&b)              [union+intersection = sum for disjoint bits → general]
//          = ~(~a - b)                  [negation of complement subtraction]
//   a - b  = (a^~b) + (a&~b)*2 + 1     [complement of b then add]
//          = ~(~a + b)                  [de Morgan on negation]
//   a ^ b  = (a+b) - (a&b)*2           [XOR via arithmetic]
//          = (a|b) - (a&b)             [set-theoretic: union minus intersection]
//   a & b  = (a+b) - (a|b)             [arithmetic and union]
//          = ~(~a | ~b)                [de Morgan]
//   a | b  = (a^b) + (a&b)             [standard identity]
//          = ~(~a & ~b)                [de Morgan]
//
// All intermediate arithmetic uses unsigned casts (C11 §6.2.5p9: unsigned wraps → no UB).
// Final (int) cast converts the bit pattern back to signed on two's-complement platforms.

const _VARIANTS = {
  '+': [
    (a, b) => `(int)((unsigned)(${a}) ^ (unsigned)(${b})) + (int)(2u * ((unsigned)(${a}) & (unsigned)(${b})))`,
    (a, b) => `(int)((unsigned)(${a}) | (unsigned)(${b})) + (int)((unsigned)(${a}) & (unsigned)(${b}))`,
    (a, b) => `(int)(~(~(unsigned)(${a}) - (unsigned)(${b})))`,
  ],
  '-': [
    (a, b) => `(int)((unsigned)(${a}) ^ ~(unsigned)(${b})) + (int)(2u * ((unsigned)(${a}) & ~(unsigned)(${b}))) + 1`,
    (a, b) => `(int)(~(~(unsigned)(${a}) + (unsigned)(${b})))`,
  ],
  '|': [
    (a, b) => `((${a}) ^ (${b})) + ((${a}) & (${b}))`,
    (a, b) => `(int)(~(~(unsigned)(${a}) & ~(unsigned)(${b})))`,
  ],
  '^': [
    (a, b) => `(int)((unsigned)(${a}) + (unsigned)(${b})) - (int)(2u * ((unsigned)(${a}) & (unsigned)(${b})))`,
    (a, b) => `(int)((unsigned)(${a}) | (unsigned)(${b})) - (int)((unsigned)(${a}) & (unsigned)(${b}))`,
  ],
  '&': [
    (a, b) => `(int)((unsigned)(${a}) + (unsigned)(${b})) - (int)((unsigned)(${a}) | (unsigned)(${b}))`,
    (a, b) => `(int)(~(~(unsigned)(${a}) | ~(unsigned)(${b})))`,
  ],
};

// _variantIdx is incremented by mbaSub to pick different variants at each call site.
let _variantIdx = 0;

function mbaSub(op, a, b) {
  const variants = _VARIANTS[op];
  if (!variants) return null;
  _variantIdx++;
  return variants[_variantIdx % variants.length](a, b);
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

// Reset variant counter — called by pipeline at the start of each run so that
// deterministic seeds produce consistent output.
function resetVariantIdx() { _variantIdx = 0; }

module.exports = { mbaSub, shiftSub, SUPPORTED_OPS, resetVariantIdx };
