'use strict';
// ClearShield 2.2 — Block splitter
//
// Post-processes a built CFG to split large blocks into smaller sub-blocks.
// A block with more than `maxStmts` statements is split at a random midpoint:
//   original block: stmts[0..split-1], next = newBlock.id
//   new block:      stmts[split..end], original edges (cond/isRet/next)
//
// This increases CFG density without changing program semantics.

const { BasicBlock } = require('./block');
const { newStateId }  = require('./builder');

function splitBlocks(blocks, rng, maxStmts = 3) {
  const result = [];
  for (const b of blocks) {
    result.push(b);
    if (b.stmts.length <= maxStmts) continue;

    // Pick a split point: not the very last statement (would leave empty new block)
    const range = b.stmts.length - 1;        // 1..range are valid midpoints
    const splitAt = 1 + (rng() % range);     // at least 1 stmt stays in b

    const newId = newStateId(rng);
    const tail = new BasicBlock(newId);

    tail.stmts = b.stmts.slice(splitAt);
    tail.cond  = b.cond;
    tail.yes   = b.yes;
    tail.no    = b.no;
    tail.next  = b.next;
    tail.isRet = b.isRet;
    tail.retV  = b.retV;

    b.stmts = b.stmts.slice(0, splitAt);
    b.cond  = null;
    b.yes   = null;
    b.no    = null;
    b.next  = newId;
    b.isRet = false;
    b.retV  = '';

    result.push(tail);
  }
  return result;
}

module.exports = { splitBlocks };
