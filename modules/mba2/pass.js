'use strict';
// AST-based MBA pass using tree-sitter.
// Top-down traversal: when a binary_expression is substituted, its subtree
// is NOT recursed into, so edits within one pass never overlap.

const { parse }      = require('../ast/parser');
const { applyEdits } = require('../ast/editor');
const { mbaSub, shiftSub, SUPPORTED_OPS } = require('./identities');

// Returns true if any ancestor is a preprocessor directive.
function isInPreprocessor(node) {
  let p = node.parent;
  while (p) {
    if (p.type.startsWith('preproc_')) return true;
    p = p.parent;
  }
  return false;
}

// Returns true if node is the value expression of a case_statement.
// case values must be integer constant expressions; we must not produce
// non-constant expressions there.
function isInCaseValue(node) {
  let curr = node;
  let p = node.parent;
  while (p) {
    if (p.type === 'case_statement') {
      // namedChild(0) is the value expression (before the colon)
      return p.namedChild(0) === curr;
    }
    curr = p;
    p = p.parent;
  }
  return false;
}

// Returns true if this binary_expression is the operand of a pointer dereference
// like *(p + 2) — tree-sitter uses pointer_expression for this, not unary_expression.
function isInsidePointerDeref(node) {
  let p = node.parent;
  if (p && p.type === 'parenthesized_expression') p = p.parent;
  return p !== null && p !== undefined &&
         (p.type === 'pointer_expression' || p.type === 'unary_expression');
}

// Find the operator anonymous child of a binary_expression.
// Searches for the first anonymous child whose type is in SUPPORTED_OPS.
function getOperatorNode(node) {
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (!child.isNamed && SUPPORTED_OPS.has(child.type)) return child;
  }
  return null;
}

// C keywords that must never appear as expression operands — tree-sitter error
// recovery can create binary_expression nodes with keyword children when surrounding
// code has a parse error (e.g. 'default:' moved inside an if block by BCF/opaque).
const C_KEYWORDS = new Set([
  'return','break','continue','goto','default','case',
  'if','else','while','for','do','switch',
  'sizeof','typeof','__typeof__',
]);

// Returns true if the subtree rooted at node contains a call_expression.
// MBA must not substitute when a call is an operand — the substitution would
// call the function multiple times (e.g. fib(n-1)+fib(n-2) → fib appears ×4).
function containsCall(node) {
  if (!node) return false;
  if (node.type === 'call_expression') return true;
  for (let i = 0; i < node.childCount; i++) {
    if (containsCall(node.child(i))) return true;
  }
  return false;
}

// Returns true if text contains a post/pre increment or decrement operator.
// MBA identities duplicate their operands, so s[i++] would increment i twice.
function hasSideEffect(text) {
  return /\+\+|--/.test(text);
}

// Returns true if text contains a 64-bit integer literal suffix (LL/ULL/etc.)
// MBA identities cast to (unsigned) which is 32-bit, truncating high bits.
const RE_64BIT = /\b(?:0[xX][0-9a-fA-F]+|[0-9]+)[uU]?[lL]{2}[uU]?\b/;
function is64BitExpr(text) {
  return RE_64BIT.test(text);
}

// Recursively collect MBA edits (top-down, non-overlapping).
function collectEdits(node, src, edits) {
  if (!node) return;

  if (node.type === 'binary_expression' && !node.hasError) {
    if (!isInPreprocessor(node) && !isInCaseValue(node) && !isInsidePointerDeref(node)) {
      const opNode = getOperatorNode(node);
      if (opNode) {
        const left  = node.childForFieldName('left')  || node.namedChild(0);
        const right = node.childForFieldName('right') || node.namedChild(1);

        if (left && right) {
          const leftText  = src.slice(left.startIndex, left.endIndex);
          const rightText = src.slice(right.startIndex, right.endIndex);
          // Guard: skip if either operand is a bare C keyword (parse-error artefact)
          if (C_KEYWORDS.has(leftText) || C_KEYWORDS.has(rightText)) {
            for (let i = 0; i < node.childCount; i++) collectEdits(node.child(i), src, edits);
            return;
          }
          // Guard: skip if either operand contains a function call — substituting
          // would evaluate the call multiple times (e.g. fib(n-1)+fib(n-2) × 4 calls).
          if (containsCall(left) || containsCall(right)) {
            for (let i = 0; i < node.childCount; i++) collectEdits(node.child(i), src, edits);
            return;
          }
          // Guard: skip if either operand has side effects (++/--) — MBA duplicates
          // operands so s[i++] would increment i multiple times.
          if (hasSideEffect(leftText) || hasSideEffect(rightText)) {
            for (let i = 0; i < node.childCount; i++) collectEdits(node.child(i), src, edits);
            return;
          }
          // Guard: skip if either operand is a 64-bit literal — MBA casts to
          // (unsigned) which is 32-bit, truncating the high 32 bits.
          if (is64BitExpr(leftText) || is64BitExpr(rightText)) {
            for (let i = 0; i < node.childCount; i++) collectEdits(node.child(i), src, edits);
            return;
          }
          const op = opNode.type;

          let replacement = null;
          if (op === '<<' || op === '>>') {
            replacement = shiftSub(op, leftText, rightText);
          } else {
            replacement = mbaSub(op, leftText, rightText);
          }

          if (replacement !== null) {
            edits.push({
              startByte: node.startIndex,
              endByte:   node.endIndex,
              text:      `(${replacement})`,
            });
            return; // substituted — skip subtree
          }
        }
      }
    }
  }

  for (let i = 0; i < node.childCount; i++) {
    collectEdits(node.child(i), src, edits);
  }
}

// Apply one pass of MBA substitution. Returns { result, count }.
function mbaPassAST(src) {
  let tree;
  try { tree = parse(src); } catch (_) { return { result: src, count: 0 }; }
  const edits = [];
  collectEdits(tree.rootNode, src, edits);
  if (edits.length === 0) return { result: src, count: 0 };
  return { result: applyEdits(src, edits), count: edits.length };
}

module.exports = { mbaPassAST };
