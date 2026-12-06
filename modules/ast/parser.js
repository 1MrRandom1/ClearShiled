'use strict';
// AST parser singleton — wraps tree-sitter with the C grammar.
// All transforms share one Parser instance; tree-sitter is not thread-safe
// but Node.js is single-threaded so this is fine.

const Parser = require('tree-sitter');
const C = require('tree-sitter-c');

let _parser = null;

function getParser() {
  if (!_parser) {
    _parser = new Parser();
    _parser.setLanguage(C);
  }
  return _parser;
}

/**
 * Parse a C source string and return the tree-sitter tree.
 * @param {string} src
 * @returns {import('tree-sitter').Tree}
 */
function parse(src) {
  return getParser().parse(src);
}

/**
 * Returns the C Language object (useful for Query construction).
 */
function getLanguage() {
  return C;
}

module.exports = { parse, getLanguage };
