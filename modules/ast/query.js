'use strict';
// Thin helpers built on top of walk.js.
const { walkNamed } = require('./walk');

/**
 * Collect all named nodes of a given type.
 * @param {import('tree-sitter').SyntaxNode} root
 * @param {string|string[]} types  — node type(s) to collect
 * @returns {import('tree-sitter').SyntaxNode[]}
 */
function findAll(root, types) {
  const wanted = Array.isArray(types) ? new Set(types) : new Set([types]);
  const found = [];
  walkNamed(root, {
    enter(node) {
      if (wanted.has(node.type)) found.push(node);
    }
  });
  return found;
}

/**
 * Find first named node of a given type, or null.
 */
function findFirst(root, types) {
  const wanted = Array.isArray(types) ? new Set(types) : new Set([types]);
  let result = null;
  walkNamed(root, {
    enter(node) {
      if (result) return 'skip';
      if (wanted.has(node.type)) { result = node; return 'skip'; }
    }
  });
  return result;
}

/**
 * Returns true if the subtree rooted at `node` contains any node of `types`.
 */
function containsType(node, types) {
  return findFirst(node, types) !== null;
}

/**
 * Collect all function_definition nodes in the translation unit.
 * Returns array of {node, name, retType, params, body} convenience objects.
 * @param {import('tree-sitter').SyntaxNode} root  — translation_unit
 * @returns {Array}
 */
function findFunctions(root) {
  const defs = findAll(root, 'function_definition');
  return defs.map(node => {
    const declarator = node.childForFieldName('declarator');
    const bodyNode = node.childForFieldName('body');
    const typeNode = node.childForFieldName('type');

    // Drill into pointer_declarator → function_declarator if needed
    let funcDecl = declarator;
    while (funcDecl && funcDecl.type !== 'function_declarator') {
      funcDecl = funcDecl.namedChild(0);
    }

    const nameNode = funcDecl && funcDecl.childForFieldName('declarator');
    const name = nameNode ? nameNode.text : '<anon>';
    const retType = typeNode ? typeNode.text : 'int';

    return { node, name, retType, body: bodyNode, declarator };
  });
}

module.exports = { findAll, findFirst, containsType, findFunctions };
