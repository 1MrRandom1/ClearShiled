'use strict';
// ── CONSTANT ENCODING ────────────────────────────────────────────────────────
// Reference: Collberg, Thomborson & Low (1997) §3.3
//
// Replaces integer literals with equivalent expressions evaluated at runtime
// (with -O0) so the decompiled binary no longer shows the raw constant value.
//
// Five encoding strategies (chosen randomly per constant):
//   0. XOR split:        val  →  (KEY ^ (val ^ KEY))
//   1. Add noise:        val  →  ((val + N) - N)
//   2. Shift double:     val  →  ((val << 1) >> 1)   [val ≤ 0x7FFF]
//   3. 3-way XOR:        val  →  (A ^ B ^ C)          where A^B^C = val
//   4. Arithmetic chain: val  →  ((val+A+B) - A - B)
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

function encodeOne(val) {
  const strategy = rng() % 5;

  if (strategy === 0) {
    // XOR split: val = KEY ^ (val ^ KEY)
    const key = (rng() % 0xFE) + 2;          // 2..255
    const enc = (val ^ key) & 0xFFFFFFFF;
    return `(0x${key.toString(16).toUpperCase()}U ^ 0x${enc.toString(16).toUpperCase()}U)`;

  } else if (strategy === 1) {
    // Add noise: (val + noise) - noise
    const noise = (rng() % 0xFE) + 2;
    const shifted = val + noise;
    return `((0x${shifted.toString(16).toUpperCase()}U - 0x${noise.toString(16).toUpperCase()}U))`;

  } else if (strategy === 2) {
    // Shift double: (val * 2) >> 1  — only valid for val ≤ 0x7FFF
    if (val > 0x7FFF) {
      // Fall back to XOR split for large values
      const key = (rng() % 0xFE) + 2;
      const enc = (val ^ key) & 0xFFFFFFFF;
      return `(0x${key.toString(16).toUpperCase()}U ^ 0x${enc.toString(16).toUpperCase()}U)`;
    }
    const doubled = (val * 2) & 0xFFFF;
    return `((0x${doubled.toString(16).toUpperCase()}U >> 1))`;

  } else if (strategy === 3) {
    // 3-way XOR: (A ^ B ^ C) where A ^ B ^ C = val
    // XOR of values ≤ 0xFFFF stays ≤ 0xFFFF (no bit-width increase).
    const A = rng() & 0xFFFF;
    const B = rng() & 0xFFFF;
    const C = val ^ A ^ B;        // C = val ^ A ^ B, so A ^ B ^ C = val
    return `(0x${A.toString(16).toUpperCase()}U ^ 0x${B.toString(16).toUpperCase()}U ^ 0x${C.toString(16).toUpperCase()}U)`;

  } else {
    // Arithmetic chain: (val + A + B) - A - B
    // A, B ≤ 0xFFF keeps the intermediate sum within 17 bits (safe for unsigned).
    const A = (rng() & 0xFFF) + 1;   // 1..4095
    const B = (rng() & 0xFFF) + 1;   // 1..4095
    const sum = val + A + B;          // ≤ 0xFFFF + 0xFFF + 0xFFF = 0x11FFD
    return `((0x${sum.toString(16).toUpperCase()}U - 0x${A.toString(16).toUpperCase()}U - 0x${B.toString(16).toUpperCase()}U))`;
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

        const val = m.startsWith('0x') ? parseInt(m, 16) : parseInt(m, 10);
        if (val <= 1 || val > 0xFFFF)        return m;  // skip 0, 1, large
        if ((rng() / 0x100000000) > density)   return m;  // probabilistic

        count++;
        return encodeOne(val);
      }
    );

    out.push(encoded);
  }

  return { result: out.join('\n'), count };
}

module.exports = { encodeConstants };
