'use strict';
// String encryption v2.  Drop-in replacement for modules/xor_strings.js.
//
// Improvements over v1:
//   - Covers ALL string literals including printf format strings (% not skipped)
//   - Uses tree-sitter to find strings correctly (no regex false-positives)
//   - Generates standalone static decode functions (no GCC __extension__ needed)
//   - Works on GCC, Clang, and MSVC
//   - Degree-2 uses per-string rolling key with random twist
//
// Returns { result, preamble, count }:
//   result:   source with string literals replaced by _cs_decXXXX() calls
//   preamble: C source block of all generated decode functions (prepend to source)
//   count:    number of strings encrypted

const { rng, rh } = require('../utils');
const { findStringLiterals } = require('./scanner');
const { genDecoder } = require('./encoder');
const { applyEdits }  = require('../ast/editor');

function xorStrings2(src, degree = 1) {
  const literals = findStringLiterals(src);
  if (literals.length === 0) return { result: src, count: 0, preamble: '' };

  const decoderDecls = [];
  const edits = [];
  let count = 0;

  for (const lit of literals) {
    const id      = rh(8);           // 8-hex-char unique ID
    const baseKey = rng() & 0xFF;    // random single-byte key
    // At degree >= 2, mix all three schemes per-string for maximum variety.
    // This prevents bulk de-obfuscation scripts that assume a single scheme.
    const perStrDeg = degree >= 2 ? (1 + (rng() % 3)) : degree;
    const { fnName, decl } = genDecoder(id, lit.bytes, baseKey, perStrDeg);
    decoderDecls.push(decl);
    edits.push({
      startByte: lit.startByte,
      endByte:   lit.endByte,
      text:      `${fnName}()`,
    });
    count++;
  }

  const result  = applyEdits(src, edits);
  const preamble = decoderDecls.join('\n') + '\n';
  return { result, count, preamble };
}

module.exports = { xorStrings2 };
