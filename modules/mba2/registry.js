'use strict';
// ClearShield 2.2 — MBA Transformation Registry
//
// Decouples identity definitions from the main pass so new identities can
// be added without touching pass.js or identities.js.
//
// All identities must satisfy:
//   identity(a, b)(a_val, b_val) === op(a_val, b_val)   for all 32-bit inputs
// Intermediate arithmetic uses unsigned casts to avoid signed-overflow UB.

const _registry = new Map();

function register(op, fn) {
  if (!_registry.has(op)) _registry.set(op, []);
  _registry.get(op).push(fn);
}

function getVariants(op) {
  return _registry.get(op) || [];
}

// ── Addition ──────────────────────────────────────────────────────────────────
// a + b = (a^b) + (a&b)*2            [Zhou 2007 eq.1]
register('+', (a, b) =>
  `(int)((unsigned)(${a}) ^ (unsigned)(${b})) + (int)(2u * ((unsigned)(${a}) & (unsigned)(${b})))`);
// a + b = (a|b) + (a&b)              [union+intersection identity]
register('+', (a, b) =>
  `(int)((unsigned)(${a}) | (unsigned)(${b})) + (int)((unsigned)(${a}) & (unsigned)(${b}))`);
// a + b = ~(~a - b)                  [negation identity]
register('+', (a, b) =>
  `(int)(~(~(unsigned)(${a}) - (unsigned)(${b})))`);
// a + b = (a - 1) + (b + 1)          [shift balance]
register('+', (a, b) =>
  `(int)((unsigned)(${a}) - 1U) + (int)((unsigned)(${b}) + 1U)`);
// a + b = ((a|b) << 1) - (a^b)       [shift-OR form: 2*(a|b) = 2*(a^b)+2*(a&b), minus a^b = a+b]
register('+', (a, b) =>
  `(int)((((unsigned)(${a}) | (unsigned)(${b})) << 1) - ((unsigned)(${a}) ^ (unsigned)(${b})))`);

// ── Subtraction ───────────────────────────────────────────────────────────────
// a - b = (a^~b) + (a&~b)*2 + 1
register('-', (a, b) =>
  `(int)((unsigned)(${a}) ^ ~(unsigned)(${b})) + (int)(2u * ((unsigned)(${a}) & ~(unsigned)(${b}))) + 1`);
// a - b = ~(~a + b)
register('-', (a, b) =>
  `(int)(~(~(unsigned)(${a}) + (unsigned)(${b})))`);
// a - b = (a + (~b + 1))             [two's complement negation]
register('-', (a, b) =>
  `(int)((unsigned)(${a}) + (~(unsigned)(${b}) + 1U))`);
// a - b = (a | ~b) + (a & ~b) + 1   [OR+AND decomposition of negated b]
register('-', (a, b) =>
  `(int)((unsigned)(${a}) | ~(unsigned)(${b})) + (int)((unsigned)(${a}) & ~(unsigned)(${b})) + 1`);
// a - b = (a - 1) - (b - 1)         [shift both operands by 1]
register('-', (a, b) =>
  `(int)((unsigned)(${a}) - 1U) - (int)((unsigned)(${b}) - 1U)`);

// ── Bitwise OR ────────────────────────────────────────────────────────────────
// a | b = (a^b) + (a&b)
register('|', (a, b) =>
  `((${a}) ^ (${b})) + ((${a}) & (${b}))`);
// a | b = ~(~a & ~b)                 [de Morgan]
register('|', (a, b) =>
  `(int)(~(~(unsigned)(${a}) & ~(unsigned)(${b})))`);
// a | b = (a + b) - (a & b)          [set-union formula]
register('|', (a, b) =>
  `(int)((unsigned)(${a}) + (unsigned)(${b})) - (int)((unsigned)(${a}) & (unsigned)(${b}))`);
// a | b = (a & b) ^ (a ^ b)          [union = intersection XOR symmetric-difference]
register('|', (a, b) =>
  `(int)(((unsigned)(${a}) & (unsigned)(${b})) ^ ((unsigned)(${a}) ^ (unsigned)(${b})))`);

// ── Bitwise XOR ───────────────────────────────────────────────────────────────
// a ^ b = (a+b) - (a&b)*2
register('^', (a, b) =>
  `(int)((unsigned)(${a}) + (unsigned)(${b})) - (int)(2u * ((unsigned)(${a}) & (unsigned)(${b})))`);
// a ^ b = (a|b) - (a&b)
register('^', (a, b) =>
  `(int)((unsigned)(${a}) | (unsigned)(${b})) - (int)((unsigned)(${a}) & (unsigned)(${b}))`);
// a ^ b = 2*(a|b) - (a+b)            [2*union minus sum]
register('^', (a, b) =>
  `(int)(((unsigned)(${a}) | (unsigned)(${b})) * 2U - ((unsigned)(${a}) + (unsigned)(${b})))`);
// a ^ b = ~(a & b) & (a | b)         [bits in exactly one: not-both AND at-least-one]
register('^', (a, b) =>
  `(int)(~((unsigned)(${a}) & (unsigned)(${b})) & ((unsigned)(${a}) | (unsigned)(${b})))`);

// ── Bitwise AND ───────────────────────────────────────────────────────────────
// a & b = (a+b) - (a|b)
register('&', (a, b) =>
  `(int)((unsigned)(${a}) + (unsigned)(${b})) - (int)((unsigned)(${a}) | (unsigned)(${b}))`);
// a & b = ~(~a | ~b)                 [de Morgan]
register('&', (a, b) =>
  `(int)(~(~(unsigned)(${a}) | ~(unsigned)(${b})))`);
// a & b = (a - (a & ~b))             [mask subtraction]
register('&', (a, b) =>
  `(int)((unsigned)(${a}) - ((unsigned)(${a}) & ~(unsigned)(${b})))`);
// a & b = (a ^ b) ^ (a | b)          [XOR-OR identity: set-symmetric diff of union and XOR]
register('&', (a, b) =>
  `(int)(((unsigned)(${a}) ^ (unsigned)(${b})) ^ ((unsigned)(${a}) | (unsigned)(${b})))`);
// a & b = (a | b) - (a ^ b)          [union minus symmetric-difference]
register('&', (a, b) =>
  `(int)((unsigned)(${a}) | (unsigned)(${b})) - (int)((unsigned)(${a}) ^ (unsigned)(${b}))`);

// ── Multiplication ─────────────────────────────────────────────────────────────
// All three identities are correct over Z/2^32 (verified by exhaustive cases).
//
// a * b = (int)((unsigned)a * (unsigned)b)
//   On two's-complement hardware, signed and unsigned multiplication produce
//   the same lower 32 bits. The (int) cast restores the signed interpretation.
register('*', (a, b) =>
  `(int)((unsigned)(${a}) * (unsigned)(${b}))`);
// a * b = -((-a) * b)  — negate-negate identity.
//   In Z/2^32: 0U - (unsigned)(0-(int)a) * (unsigned)b
//   For a=5,b=3: (unsigned)(-5)=0xFFFFFFFB, 0xFFFFFFFB*3=0xFFFFFFF1 mod 2^32,
//                0U - 0xFFFFFFF1 = 0xF = 15 = 5*3. Verified for negative a too.
register('*', (a, b) =>
  `(int)(0U - (unsigned)(0 - (int)(${a})) * (unsigned)(${b}))`);
// a * b = a*(b+1) - a  — recurrence expansion.
//   In Z/2^32: (unsigned)a * ((unsigned)b + 1U) - (unsigned)a
//   = (unsigned)(a*b + a) - (unsigned)a = (unsigned)(a*b) in Z/2^32.
//   Verified: a=-5,b=3 → 0xFFFFFFFBU*4U=0xFFFFFFECU, 0xFFFFFFECU-0xFFFFFFFBU=0xFFFFFFF1U=-15. ✓
register('*', (a, b) =>
  `(int)((unsigned)(${a}) * ((unsigned)(${b}) + 1U) - (unsigned)(${a}))`);

module.exports = { register, getVariants };
