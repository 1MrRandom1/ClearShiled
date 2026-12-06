'use strict';
// Public API — drop-in replacement for modules/cfg_flatten.js
// flattenCFG(body: string, retType: string) → { code, blockCount } | null

const { parse }      = require('../ast/parser');
const { findAll }    = require('../ast/query');
const { CfgBuilder, newStateId } = require('./builder');
const { emit }       = require('./emitter');
const { rng }        = require('../utils');

/**
 * Flatten the control flow of a C function body.
 *
 * @param {string} body     — raw text between the outer { }
 * @param {string} retType  — return type string (e.g. "int", "void", "char *")
 * @returns {{ code: string, blockCount: number } | null}
 */
function flattenCFG(body, retType) {
  const src = `void _cs_dummy_(void) {${body}}`;
  let tree;
  try { tree = parse(src); } catch (_) { return null; }

  const root = tree.rootNode;
  if (findAll(root, 'ERROR').length > 0) return null;

  const fnNode = root.namedChild(0);
  if (!fnNode || fnNode.type !== 'function_definition') return null;

  const bodyNode = fnNode.childForFieldName('body');
  if (!bodyNode) return null;

  const exitId  = newStateId(rng);
  const builder = new CfgBuilder(rng, exitId);

  const entryBlock = builder.build(bodyNode);
  if (!entryBlock) return null;  // hasGoto or other bail-out

  const blocks     = builder.blocks;
  const blockCount = blocks.length;
  if (blockCount === 0) return null;

  const code = emit(blocks, entryBlock.id, exitId, retType || 'int', rng, builder.hoistedDecls);
  return { code, blockCount };
}

module.exports = { flattenCFG };
