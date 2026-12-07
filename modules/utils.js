'use strict';
// ── Shared utilities used by all modules ────────────────────────────────────

const crypto = require('crypto');

let _seed = Date.now();

// Set a deterministic seed for reproducible builds (ClearShield 2.1).
// Pass a 32-bit integer or a string (hashed to uint32).
function seedWith(s) {
  if (typeof s === 'string') {
    // FNV-1a-32 of the string — deterministic across calls
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    }
    _seed = h;
  } else {
    _seed = (s >>> 0) || 1;
  }
}

function reseed() { _seed = Date.now() ^ (Math.random() * 0xFFFFFF | 0); }

function rng() {
  _seed = Math.imul(_seed ^ (_seed >>> 15), 0x2c1b3c6d) | 0;
  _seed = Math.imul(_seed ^ (_seed >>> 12), 0x297a2d39) | 0;
  return (_seed ^ (_seed >>> 15)) >>> 0;
}

function rh(n = 8) {
  let r = '';
  for (let i = 0; i < n; i++) r += '0123456789abcdef'[rng() % 16];
  return r;
}

// Random symbol name: _a3f2b1c4
function rs() { return '_' + rh(8); }

// Hash-based state ID for CFG: 0xA4F3B291U
function stateId() {
  let h = (rng() ^ 0x45d9f3b) >>> 0;
  h = Math.imul((h >> 16) ^ h, 0x45d9f3b) >>> 0;
  h = Math.imul((h >> 16) ^ h, 0x45d9f3b) >>> 0;
  return '0x' + (((h >> 16) ^ h) >>> 0).toString(16).toUpperCase().padStart(8, '0') + 'U';
}

// Find matching closing brace starting from index 'start' (where src[start] === '{')
function matchBrace(s, start) {
  let d = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === '{') d++;
    else if (s[i] === '}') { if (--d === 0) return i; }
  }
  return -1;
}

// Find matching closing paren starting from index 'start' (where src[start] === '(')
function matchParen(s, start) {
  let d = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === '(') d++;
    else if (s[i] === ')') { if (--d === 0) return i; }
  }
  return -1;
}

// Strip all // and /* */ comments
function stripComments(src) {
  let r = '', i = 0;
  while (i < src.length) {
    if (src[i] === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (src[i] === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i - 1] === '*' && src[i] === '/')) i++;
      i++;
      continue;
    }
    r += src[i++];
  }
  return r;
}

// Find all function definitions in source, returns array of {start,end,sig,body,name}
function findFunctions(src) {
  const fns = [];
  const re = /\b((?:static\s+)?(?:inline\s+)?(?:int|void|char|long|short|unsigned|double|float)(?:\s*\*)?)\s+([a-zA-Z_]\w*)\s*\([^)]*\)\s*\{/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const bodyStart = m.index + m[0].length - 1;
    const bodyEnd = matchBrace(src, bodyStart);
    if (bodyEnd === -1) continue;
    fns.push({
      start: m.index, end: bodyEnd,
      sig: m[0].slice(0, -1).trim(),
      body: src.slice(bodyStart + 1, bodyEnd),
      name: m[2]
    });
  }
  return fns;
}

// SHA-256-based symbol name: deterministic per (salt, identifier) pair,
// cryptographically unpredictable without the salt.
// Returns '_' + 8-char hex-or-lookalike string.
// Two different identifiers collide with probability ~1.2e-6 at 100 symbols.
function sha256Name(salt, id) {
  const h = crypto.createHash('sha256')
    .update(String(salt) + '\x00' + id)
    .digest('hex');
  const raw = h.slice(0, 8);
  // Deterministic lookalike substitution: bit 0 of the 9th nibble is
  // unpredictable from the name alone without the full hash.
  return '_' + (parseInt(h[8], 16) & 1
    ? raw.replace(/0/g, 'O').replace(/1/g, 'l')
    : raw);
}

module.exports = { reseed, seedWith, rng, rh, rs, stateId, matchBrace, matchParen, stripComments, findFunctions, sha256Name };
