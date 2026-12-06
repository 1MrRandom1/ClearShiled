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
// a + b = (a - 1) + (b + 1)          [shift balance — different textual shape]
register('+', (a, b) =>
  `(int)((unsigned)(${a}) - 1U) + (int)((unsigned)(${b}) + 1U)`);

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

// ── Bitwise XOR ───────────────────────────────────────────────────────────────
// a ^ b = (a+b) - (a&b)*2
register('^', (a, b) =>
  `(int)((unsigned)(${a}) + (unsigned)(${b})) - (int)(2u * ((unsigned)(${a}) & (unsigned)(${b})))`);
// a ^ b = (a|b) - (a&b)
register('^', (a, b) =>
  `(int)((unsigned)(${a}) | (unsigned)(${b})) - (int)((unsigned)(${a}) & (unsigned)(${b}))`);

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

module.exports = { register, getVariants };
