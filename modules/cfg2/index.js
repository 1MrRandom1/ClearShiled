'use strict';
// Public API for CFG flattening.
// flattenCFG(body, retType, opts) → { code, blockCount, strategy, metrics } | null
//
// 2.1 opts.cfgStrategy: 'A'|'B'|'C'|'auto'
// 2.2 opts.cfgStrategy: 'A'|'B'|'C'|'D'|'auto'
// 2.2 opts.splitBlocks:  true (default) — post-build block splitting for denser CFG
// 2.2 opts.maxStmtsPerBlock: int (default 3) — max stmts before a block is split
//
// Returned metrics (2.2):
//   originalBlockCount  — blocks before splitting
//   blockCount          — blocks after splitting
//   edgeCount           — total CFG edges
//   cyclomaticComplexity — McCabe's M = E - N + 2

const { parse }          = require('../ast/parser');
const { findAll }        = require('../ast/query');
const { CfgBuilder, newStateId } = require('./builder');
const { emitMultiTagged }   = require('./emitter_multi');
const { splitBlocks }       = require('./splitter');
const { rng }            = require('../utils');

function computeMetrics(blocks) {
  let edges = 0;
  for (const b of blocks) {
    if (b.isRet)      edges += 1;   // → exit
    else if (b.cond)  edges += 2;   // → yes, → no
    else              edges += 1;   // → next or exit
  }
  // Include the exit node (+1 node); P=1 connected component
  const nodes = blocks.length + 1;
  return {
    edgeCount:            edges,
    cyclomaticComplexity: Math.max(1, edges - nodes + 2),
  };
}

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

  const originalBlocks    = builder.blocks;
  const originalBlockCount = originalBlocks.length;
  if (originalBlockCount === 0) return null;

  // 2.2: optional block splitting for denser CFG (default on)
  const doSplit    = !opts || opts.splitBlocks !== false;
  const maxStmts   = (opts && opts.maxStmtsPerBlock) || 3;
  const blocks     = doSplit ? splitBlocks(originalBlocks, rng, maxStmts) : originalBlocks;
  const blockCount = blocks.length;

  // Compute CFG metrics before emitting
  const { edgeCount, cyclomaticComplexity } = computeMetrics(blocks);

  // Strategy selection
  const strategy = (opts && opts.cfgStrategy) || 'auto';
  const { code, strategy: usedStrategy } = emitMultiTagged(
    blocks, entryBlock.id, exitId, retType || 'int', rng, builder.hoistedDecls, strategy
  );

  return {
    code,
    blockCount,
    strategy:            usedStrategy,
    originalBlockCount,
    edgeCount,
    cyclomaticComplexity,
  };
}

module.exports = { flattenCFG };
