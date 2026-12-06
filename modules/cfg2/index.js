'use strict';
// Public API — drop-in replacement for modules/cfg_flatten.js
// flattenCFG(body, retType, opts) → { code, blockCount, strategy } | null
//
// opts.cfgStrategy: 'A'|'B'|'C'|'auto' (default 'auto' — random per function)
//   A = XOR-split state + while/switch  (original)
//   B = ADD-split state + while/switch  (new in 2.1)
//   C = XOR-split state + for/if-else   (new in 2.1)

const { parse }      = require('../ast/parser');
const { findAll }    = require('../ast/query');
const { CfgBuilder, newStateId } = require('./builder');
const { emit }              = require('./emitter');
const { emitMultiTagged }   = require('./emitter_multi');
const { rng }        = require('../utils');

function flattenCFG(body, retType, opts) {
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
  if (!entryBlock) return null;

  const blocks     = builder.blocks;
  const blockCount = blocks.length;
  if (blockCount === 0) return null;

  // 2.1: strategy selection — 'auto' chooses randomly per function
  const strategy = (opts && opts.cfgStrategy) || 'auto';
  const { code, strategy: usedStrategy } = emitMultiTagged(
    blocks, entryBlock.id, exitId, retType || 'int', rng, builder.hoistedDecls, strategy
  );
  return { code, blockCount, strategy: usedStrategy };
}

module.exports = { flattenCFG };
