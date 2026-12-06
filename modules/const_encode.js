'use strict';
// ── CONSTANT ENCODING ────────────────────────────────────────────────────────
// Reference: Collberg, Thomborson & Low (1997) §3.3
//
// Replaces integer literals with equivalent XOR-split expressions:
//   42  →  (0x2BU ^ 0x01U)   where ENC = 42 ^ KEY, KEY = random
//
// In IDA/Ghidra decompiled output, the constant 42 becomes a bitwise
// expression — the reverser cannot immediately read the value.
//
// Three encodings (chosen randomly per constant):
//   XOR split:   val  →  (KEY ^ (val ^ KEY))
//   Add noise:   val  →  ((val + N) - N)          shifted addition
//   Shift pair:  val  →  ((val << 1) >> 1)         re-shift no-op
//
// Skipped:
//   • 0 and 1  — too common, encoding adds no meaningful entropy
//   • val > 0xFFFF  — large constants may be flags/timestamps
//   • Lines with %  — format strings (printf, sprintf)
//   • Preprocessor lines  — #define, #include, etc.
//   • case X: labels  — C requires integer constant expressions there
//   • Already-encoded hex inside XOR string blocks  — large vals skipped above
// ────────────────────────────────────────────────────────────────────────────

const { rng } = require('./utils');

function encodeOne(val) {
  const strategy = rng() % 3;
  if (strategy === 0) {
    // XOR split
    const key = (rng() % 0xFE) + 2;          // 2..255
    const enc = (val ^ key) & 0xFFFFFFFF;
    return `(0x${key.toString(16).toUpperCase()}U ^ 0x${enc.toString(16).toUpperCase()}U)`;
  } else if (strategy === 1) {
    // Add noise: (val + noise) - noise  — do NOT mask shifted to 0xFFFF because
    // masking can create shifted < noise, causing unsigned underflow → wrong int value.
    const noise = (rng() % 0xFE) + 2;
    const shifted = val + noise;  // exact, no wrap: always > noise
    return `((0x${shifted.toString(16).toUpperCase()}U - 0x${noise.toString(16).toUpperCase()}U))`;
  } else {
    // Shift: (val * 2) >> 1  — works as long as val fits in 15 bits
    if (val > 0x7FFF) {
      // Fall back to XOR split for large values
      const key = (rng() % 0xFE) + 2;
      const enc = (val ^ key) & 0xFFFFFFFF;
      return `(0x${key.toString(16).toUpperCase()}U ^ 0x${enc.toString(16).toUpperCase()}U)`;
    }
    const doubled = (val * 2) & 0xFFFF;
    return `((0x${doubled.toString(16).toUpperCase()}U >> 1))`;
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
