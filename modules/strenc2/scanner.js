'use strict';
// AST-based string literal scanner.
// Uses tree-sitter to find C string_literal nodes and extract their content,
// filtering out contexts where replacing with a function call would be unsafe.

const { parse } = require('../ast/parser');

// Parse C escape sequences from string content (without outer quotes).
function parseEscapes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\' && i + 1 < str.length) {
      switch (str[i + 1]) {
        case 'n':  bytes.push(10); i++; break;
        case 't':  bytes.push(9);  i++; break;
        case 'r':  bytes.push(13); i++; break;
        case '0':  bytes.push(0);  i++; break;
        case '\\': bytes.push(92); i++; break;
        case '"':  bytes.push(34); i++; break;
        case '\'': bytes.push(39); i++; break;
        case 'a':  bytes.push(7);  i++; break;
        case 'b':  bytes.push(8);  i++; break;
        case 'v':  bytes.push(11); i++; break;
        case 'f':  bytes.push(12); i++; break;
        case 'x': {
          // \xHH hex escape
          const hex = str.slice(i + 2, i + 4);
          if (/^[0-9a-fA-F]{1,2}$/.test(hex)) {
            bytes.push(parseInt(hex, 16));
            i += 1 + hex.length;
          } else {
            bytes.push(str.charCodeAt(i));
          }
          break;
        }
        default:
          bytes.push(str.charCodeAt(i));
          break;
      }
    } else {
      bytes.push(str.charCodeAt(i));
    }
  }
  return bytes;
}

// Skip: wide / u8 / u / U prefixed strings — different encoding, don't touch.
function isWideOrPrefixed(node) {
  return /^[LuU]/.test(node.text) || node.text.startsWith('u8"');
}

// Skip: inside a preprocessor directive (#define, #if, etc.)
function isInPreprocessor(node) {
  let p = node.parent;
  while (p) {
    if (p.type.startsWith('preproc_')) return true;
    p = p.parent;
  }
  return false;
}

// Skip: not inside any function (file-scope string — may be used as array size)
function isAtFileScope(node) {
  let p = node.parent;
  while (p) {
    if (p.type === 'function_definition') return false;
    if (p.type === 'translation_unit')   return true;
    p = p.parent;
  }
  return true;
}

// Skip: initializer for a char array   e.g. char buf[] = "hello"
// Replacing with a function call would change the type from array to pointer.
function isInArrayInit(node) {
  let p = node.parent;
  while (p) {
    if (p.type === 'init_declarator') {
      const decl = p.namedChild(0);
      if (decl && decl.type === 'array_declarator') return true;
      return false;
    }
    if (p.type === 'function_definition' || p.type === 'translation_unit') return false;
    p = p.parent;
  }
  return false;
}

// Skip: inside sizeof()
function isInSizeof(node) {
  let p = node.parent;
  while (p) {
    if (p.type === 'sizeof_expression') return true;
    if (p.type === 'function_definition' || p.type === 'translation_unit') return false;
    p = p.parent;
  }
  return false;
}

// Skip: concatenated string pair — if the parent is another string_literal
// (tree-sitter may group adjacent string literals into a concatenated_string node)
function isConcatenatedPart(node) {
  return node.parent && node.parent.type === 'concatenated_string';
}

function shouldSkip(node) {
  return isWideOrPrefixed(node) ||
         isInPreprocessor(node) ||
         isAtFileScope(node)    ||
         isInArrayInit(node)    ||
         isInSizeof(node)       ||
         isConcatenatedPart(node);
}

// Find all eligible string literals.
// Returns Array<{ startByte, endByte, text, content, bytes, isFormat }>
function findStringLiterals(src) {
  let tree;
  try { tree = parse(src); } catch (_) { return []; }

  const results = [];

  function walk(node) {
    if (node.type === 'string_literal') {
      if (!shouldSkip(node)) {
        const raw = node.text;
        // Extract content between outer quotes (strip the first and last char)
        const inner = raw.slice(1, raw.length - 1);
        if (inner.length > 0) {
          const bytes = parseEscapes(inner);
          results.push({
            startByte: node.startIndex,
            endByte:   node.endIndex,
            text:      raw,
            content:   inner,
            bytes,
            isFormat:  inner.includes('%'),
          });
        }
      }
      return; // don't recurse into string_literal children
    }
    for (let i = 0; i < node.childCount; i++) {
      walk(node.child(i));
    }
  }

  walk(tree.rootNode);
  return results;
}

module.exports = { findStringLiterals, parseEscapes };
