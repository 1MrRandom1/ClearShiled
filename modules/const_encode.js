'use strict';
// ── CONSTANT ENCODING ────────────────────────────────────────────────────────
// Reference: Collberg, Thomborson & Low (1997) §3.3
//
// Replaces integer literals with equivalent expressions evaluated at runtime
// (with -O0) so the decompiled binary no longer shows the raw constant value.
//
// Six encoding strategies (chosen randomly per constant):
//   0. XOR split:        val  →  (KEY ^ (val ^ KEY))
//   1. Add noise:        val  →  ((val + N) - N)
//   2. Shift double:     val  →  ((val << 1) >> 1)   [val ≤ 0x7FFF]
//   3. 3-way XOR:        val  →  (A ^ B ^ C)          where A^B^C = val
//   4. Arithmetic chain: val  →  ((val+A+B) - A - B)
//   5. Modular inverse:  val  →  (enc * K_inv)        enc*K ≡ val (mod 2^32)
//
// Strategies 3 and 4 produce longer instruction sequences at -O0, increasing
// the work needed to identify the original constant from disassembly.
//
// Skipped:
//   • 0 and 1  — too common, encoding adds no meaningful entropy
//   • val > 0xFFFF  — large constants may be flags/timestamps/addresses
//   • Lines with %  — format strings (printf, sprintf)
//   • Preprocessor lines  — #define, #include, etc.
//   • case X: labels  — C requires integer constant expressions there
// ────────────────────────────────────────────────────────────────────────────

const { rng } = require('./utils');

// Modular inverse of k mod 2^32 (k must be odd).
// enc = val * K, decode = enc * K_inv  (product mod 2^32 = val)
// The two multipliers look like arbitrary large constants in disassembly.
function modInv32(k) {
  let x = BigInt(k), m = 1n << 32n;
  let a = x, b = m, t0 = 1n, t1 = 0n;
  while (b > 0n) {
    const q = a / b;
    [a, b] = [b, a - q * b];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return Number(((t0 % m) + m) % m);
}

// Pool of odd multipliers with known inverses (precomputed for performance).
// Using common multiplicative-hash constants for plausibility.
const ODD_MULTIPLIERS = [
  3, 5, 7, 9, 11, 13, 15, 17, 19, 23, 25, 27, 29, 31,
  2654435761, 2246822519, 1664525, 1013904223, 1540483477,
];

function encodeOne(val) {
  // For 32-bit values, only strategies that are safe at full range are allowed.
  const is32 = val > 0xFFFF;
  // Strategies 0 (XOR), 3 (3-way XOR), 4 (arith chain) work for any 32-bit val.
  // Strategy 1 (add noise) works but intermediate sum may overflow—use unsigned OK.
  // Strategy 2 (shift double) requires val ≤ 0x7FFF.
  // Strategy 5 (modular inverse): enc*inv ≡ val (mod 2^32)
  const strategy = is32 ? (rng() % 5) : (rng() % 6);

  if (strategy === 0) {
    // XOR split: val = KEY ^ (val ^ KEY) — works for any 32-bit value
    const key = ((rng() & 0xFFFF) | 2);         // 16-bit key ≥ 2
    const enc = (val ^ key) >>> 0;
    return `(0x${key.toString(16).toUpperCase()}U ^ 0x${enc.toString(16).toUpperCase()}U)`;

  } else if (strategy === 1) {
    // Add noise: (val + noise) - noise — unsigned wraps correctly
    const noise = ((rng() & 0xFFFF) | 2);
    const shifted = (val + noise) >>> 0;
    return `((0x${shifted.toString(16).toUpperCase()}U - 0x${noise.toString(16).toUpperCase()}U))`;

  } else if (strategy === 2) {
    // Shift double: (val * 2) >> 1 — only valid for val ≤ 0x7FFF
    if (val > 0x7FFF) {
      const key = ((rng() & 0xFFFF) | 2);
      const enc = (val ^ key) >>> 0;
      return `(0x${key.toString(16).toUpperCase()}U ^ 0x${enc.toString(16).toUpperCase()}U)`;
    }
    const doubled = (val * 2) & 0xFFFF;
    return `((0x${doubled.toString(16).toUpperCase()}U >> 1))`;

  } else if (strategy === 3) {
    // 3-way XOR: (A ^ B ^ C) where A ^ B ^ C = val — works at any bit width
    const A = rng() >>> 0;
    const B = rng() >>> 0;
    const C = (val ^ A ^ B) >>> 0;
    return `(0x${A.toString(16).toUpperCase()}U ^ 0x${B.toString(16).toUpperCase()}U ^ 0x${C.toString(16).toUpperCase()}U)`;

  } else if (strategy === 4) {
    // Arithmetic chain: (val + A + B) - A - B — unsigned wraps correctly mod 2^32
    const A = (rng() & 0xFFF) + 1;
    const B = (rng() & 0xFFF) + 1;
    const sum = (val + A + B) >>> 0;
    return `((0x${sum.toString(16).toUpperCase()}U - 0x${A.toString(16).toUpperCase()}U - 0x${B.toString(16).toUpperCase()}U))`;

  } else {
    // Modular inverse: (enc_literal * K_INV) mod 2^32 = val
    // enc = val * K mod 2^32; decode uses K_INV = K^-1 mod 2^32.
    // The two multiplier constants look unrelated in disassembly.
    const K = ODD_MULTIPLIERS[rng() % ODD_MULTIPLIERS.length];
    const enc = Number((BigInt(val) * BigInt(K)) & 0xFFFFFFFFn);
    const inv = modInv32(K);
    return `(0x${enc.toString(16).toUpperCase()}U * 0x${inv.toString(16).toUpperCase()}U)`;
  }
}

// Encode a 64-bit unsigned literal (BigInt) using one of three strategies.
// All strategies produce a C expression of type unsigned long long.
// XOR split covers the full 64-bit domain. Arithmetic chain uses mod-2^64 wrap.
function encode64Bit(valBig) {
  const MASK = (1n << 64n) - 1n;
  const strategy = rng() % 3;

  const rnd64 = () => ((BigInt(rng() >>> 0) << 32n) | BigInt(rng() >>> 0)) & MASK;
  const hex64 = (n) => '0x' + n.toString(16).toUpperCase().padStart(16, '0') + 'ULL';

  if (strategy === 0) {
    // XOR split: val = KEY ^ ENC
    const key = rnd64();
    const enc = (valBig ^ key) & MASK;
    return `(${hex64(key)} ^ ${hex64(enc)})`;
  } else if (strategy === 1) {
    // 3-way XOR: val = A ^ B ^ C
    const A = rnd64(), B = rnd64();
    const C = (valBig ^ A ^ B) & MASK;
    return `(${hex64(A)} ^ ${hex64(B)} ^ ${hex64(C)})`;
  } else {
    // Arithmetic chain: (val + NOISE) - NOISE mod 2^64
    const noise = rnd64();
    const sum   = (valBig + noise) & MASK;
    return `(${hex64(sum)} - ${hex64(noise)})`;
  }
}

function encodeConstants(src, density = 0.65) {
  const lines = src.split('\n');
  const out   = [];
  let count   = 0;

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip lines where encoding would break semantics
    if (
      trimmed.startsWith('#') ||
      trimmed.startsWith('case ') ||
      trimmed.startsWith('default:') ||
      trimmed.includes('%')             // format strings
    ) {
      out.push(line);
      continue;
    }

    const encoded = line.replace(
      /(?<!\.)\b(0x[0-9a-fA-F]+|[1-9][0-9]*)\b(?![UuLlxX.e])/gi,
      (m, _1, offset, full) => {
        // Skip if we are inside square brackets (array dimension / index)
        const prefix      = full.slice(0, offset);
        const openBracks  = (prefix.match(/\[/g)  || []).length;
        const closeBracks = (prefix.match(/\]/g) || []).length;
        if (openBracks > closeBracks) return m;

        // Skip if this literal is the right operand (shift count) of << or >>.
        // Encoded shift counts may evaluate to values >= 32 via GCC constant
        // folding of multiply/XOR chains, triggering -Wshift-count-overflow.
        const stripped = prefix.replace(/[\s()]+$/, '');
        if (stripped.endsWith('>>') || stripped.endsWith('<<')) return m;

        const val = m.startsWith('0x') ? parseInt(m, 16) : parseInt(m, 10);
        if (val > 0xFFFFFFFF)                return m;  // skip >32-bit values
        if ((rng() / 0x100000000) > density) return m;  // probabilistic
        // 0 and 1 are only encoded via 3-way XOR (strategy 3) to avoid trivial expressions
        if (val <= 1) {
          count++;
          const A = rng() >>> 0, B = rng() >>> 0;
          const C = (val ^ A ^ B) >>> 0;
          return `(0x${A.toString(16).toUpperCase()}U ^ 0x${B.toString(16).toUpperCase()}U ^ 0x${C.toString(16).toUpperCase()}U)`;
        }

        count++;
        return encodeOne(val);
      }
    );

    // Second pass: 64-bit hex ULL literals (9–16 hex digits + ULL/ull suffix).
    // The first pass already skips these (negative lookahead excludes U/L suffix),
    // so this pass handles them independently.
    const encoded64 = encoded.replace(
      /\b(0x[0-9a-fA-F]{9,16})(U?LL?U?)\b/gi,
      (m, hexPart, _suffix, offset, full) => {
        const prefix = full.slice(0, offset);
        // Skip preprocessor, case labels, format strings
        if (prefix.trimStart().startsWith('#'))          return m;
        if (/\bcase\s+$/.test(prefix))                   return m;
        if (prefix.includes('%'))                        return m;
        // Skip shift count positions
        const stripped = prefix.replace(/[\s()]+$/, '');
        if (stripped.endsWith('>>') || stripped.endsWith('<<')) return m;
        // Skip array dimensions / indices
        const ob = (prefix.match(/\[/g) || []).length;
        const cb = (prefix.match(/\]/g) || []).length;
        if (ob > cb) return m;

        if ((rng() / 0x100000000) > density) return m;

        let val;
        try { val = BigInt(hexPart); } catch (_) { return m; }
        count++;
        return encode64Bit(val);
      }
    );

    out.push(encoded64);
  }

  return { result: out.join('\n'), count };
}

module.exports = { encodeConstants };
