'use strict';
// MBA2 — AST-based mixed boolean-arithmetic pass.
// Drop-in replacement for modules/mba.js: exports the same applyMBA(src, degree)
// API but uses tree-sitter instead of regex for operator detection.
//
// Improvements over mba.js:
//   - Covers << and >> operators (converted to mul/div by constant)
//   - opsCount counts all substitutions across all degree passes
//   - No false positives from regex word-boundary edge cases (~v + 1, etc.)
//   - Correctly skips preprocessor directives and case-label values

const { mbaPassAST } = require('./pass');
const { mbaSub }     = require('./identities');

function applyMBA(src, degree = 1) {
  let result = src;
  let opsCount = 0;
  for (let d = 0; d < degree; d++) {
    const { result: r, count } = mbaPassAST(result);
    result = r;
    opsCount += count;
  }
  return { result, opsCount };
}

module.exports = { applyMBA, mbaSub };
