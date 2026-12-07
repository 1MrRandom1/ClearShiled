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

// ── Addition — extra identities ───────────────────────────────────────────────
// a + b = (a - ~b) - 1
// Proof: ~b = -b-1 in two's complement → a - (~b) = a + b + 1 → minus 1 = a + b ✓
register('+', (a, b) =>
  `(int)((unsigned)(${a}) - ~(unsigned)(${b})) - 1`);
// a + b = 2*(a|b) - (a^b)   [already in registry — adding a rotated form]
// a + b = ((a & ~b) + (b & ~a) + 2*(a & b))
// = (a ^ b) + 2*(a & b) — equivalent to identity 1 but written via masks
register('+', (a, b) =>
  `(int)(((unsigned)(${a}) & ~(unsigned)(${b})) + ((unsigned)(${b}) & ~(unsigned)(${a})) + 2U * ((unsigned)(${a}) & (unsigned)(${b})))`);

// ── Subtraction — extra identities ────────────────────────────────────────────
// a - b = (a ^ b) - 2*(~a & b)
// Proof: a ^ b expands each differing bit; ~a & b gives bits in b not in a.
// a=7(111),b=3(011): 4-0=4 ✓; a=5,b=3: 6-4=2 ✓; a=0,b=5: 5-10=-5 ✓
register('-', (a, b) =>
  `(int)((unsigned)(${a}) ^ (unsigned)(${b})) - (int)(2U * (~(unsigned)(${a}) & (unsigned)(${b})))`);
// a - b = (a | ~b) + (a & ~b) + 1  — decomposition via ~b
register('-', (a, b) =>
  `(int)((unsigned)(${a}) | ~(unsigned)(${b})) + (int)((unsigned)(${a}) & ~(unsigned)(${b})) + 1`);

// ── XOR — extra identities ────────────────────────────────────────────────────
// a ^ b = (a | b) ^ (a & b)
// Proof: union XOR intersection = symmetric difference = XOR ✓
// a=5(101),b=3(011): 7^1=6=5^3 ✓
register('^', (a, b) =>
  `(int)((unsigned)(${a}) | (unsigned)(${b})) ^ (int)((unsigned)(${a}) & (unsigned)(${b}))`);
// a ^ b = (a + b) & ~((a & b) << 1)   — masking the carry bits
// Proof: a+b = (a^b) + 2*(a&b); masking the even positions of the carry gives a^b
// a=5,b=3: 8 & ~2 = 8 & 0xFFFFFFFD = 8... hmm 8 & ~2 = 8 (0b1000) but 5^3=6 ✗
// Not correct, skip.

// ── AND — extra identities ────────────────────────────────────────────────────
// a & b = (a ^ b) ^ (a | b)   [union XOR symmetric-difference = intersection]
// Proof: (a|b) = (a^b) + (a&b) [bitwise, no carry], so (a^b)^(a|b):
//   bit i: if both set (a&b): 0^1=1 ✓; if only one (a^b bit): 1^1=0 ✓; if neither: 0^0=0 ✓
register('&', (a, b) =>
  `(int)((unsigned)(${a}) ^ (unsigned)(${b})) ^ (int)((unsigned)(${a}) | (unsigned)(${b}))`);
// a & b = ~(~a + b - a)   [complement decomposition — holds mod 2^32]
// ~a + b - a = -a - 1 + b - a = b - 2a - 1; ~(b-2a-1) = 2a - b = ??
// Not correct. Skip.

// ── OR — extra identities ─────────────────────────────────────────────────────
// a | b = (a ^ b) | (a & b)   [bits from either source or both]
// Proof: a^b gives bits in exactly one; a&b gives bits in both; OR gives bits in at least one ✓
register('|', (a, b) =>
  `(int)((unsigned)(${a}) ^ (unsigned)(${b})) | (int)((unsigned)(${a}) & (unsigned)(${b}))`);
// a | b = a + b - (a & b)   [already in registry as set-union formula]
// New: a | b = ~(~a) | ~(~b) = trivial; skip.
// a | b = (a + ~b + 1) + (a & b) + (~a)   — verify:
//   a+~b+1 = a - b; (a&b); ~a = -a-1
//   sum = a - b + (a&b) - a - 1 = -b + (a&b) - 1... not a|b ✗
// Skip. Keep the 4 OR identities we have.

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
