'use strict';
// Depth-first CST walker.
// visitor = { enter(node, parent, depth), leave(node, parent, depth) }
// Both enter and leave are optional.
// Returning the string 'skip' from enter() skips the node's subtree.

/**
 * Walk the CST depth-first.
 * @param {import('tree-sitter').SyntaxNode} node
 * @param {{ enter?: Function, leave?: Function }} visitor
 * @param {import('tree-sitter').SyntaxNode|null} parent
 * @param {number} depth
 */
function walk(node, visitor, parent = null, depth = 0) {
  if (!node) return;

  if (visitor.enter) {
    const result = visitor.enter(node, parent, depth);
    if (result === 'skip') return;
  }

  // Walk ALL children (named and anonymous) so compound_statement { } tokens are visited
  for (let i = 0; i < node.childCount; i++) {
    walk(node.child(i), visitor, node, depth + 1);
  }

  if (visitor.leave) {
    visitor.leave(node, parent, depth);
  }
}

/**
 * Walk only named children recursively.
 */
function walkNamed(node, visitor, parent = null, depth = 0) {
  if (!node) return;

  if (visitor.enter) {
    const result = visitor.enter(node, parent, depth);
    if (result === 'skip') return;
  }

  for (let i = 0; i < node.namedChildCount; i++) {
    walkNamed(node.namedChild(i), visitor, node, depth + 1);
  }

  if (visitor.leave) {
    visitor.leave(node, parent, depth);
  }
}

module.exports = { walk, walkNamed };
