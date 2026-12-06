'use strict';
// Basic block model for CFG flattening.
// Each block has an id (u32 hex string like "0xA1B2C3D4U"),
// a list of raw C statement strings, and routing info.

class BasicBlock {
  constructor(id) {
    this.id    = id;        // string — state ID constant
    this.stmts = [];        // string[] — raw C statements
    this.next  = null;      // string|null — unconditional next state
    this.cond  = null;      // string|null — branch condition expression
    this.yes   = null;      // string|null — state if cond is true
    this.no    = null;      // string|null — state if cond is false
    this.isRet = false;     // true → return statement
    this.retV  = '';        // return value expression (empty for void)
  }
}

module.exports = { BasicBlock };
