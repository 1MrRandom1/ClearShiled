'use strict';
// CFG Builder — walks a tree-sitter compound_statement node and
// emits BasicBlocks.  Handles break, continue, return, if/else,
// for, while, do-while, switch, and goto (skips function containing goto).

const { BasicBlock }   = require('./block');
const { findAll, containsType } = require('../ast/query');

function newStateId(rng) {
  let h = (rng() ^ 0x45d9f3b) >>> 0;
  h = Math.imul((h >> 16) ^ h, 0x45d9f3b) >>> 0;
  h = Math.imul((h >> 16) ^ h, 0x45d9f3b) >>> 0;
  return '0x' + (((h >> 16) ^ h) >>> 0).toString(16).toUpperCase().padStart(8, '0') + 'U';
}

// Node types that form the type portion of a declaration — combine all of
// them into a single type string.
const TYPE_NODE_TYPES = new Set([
  'primitive_type', 'type_identifier', 'sized_type_specifier',
  'type_qualifier', 'storage_class_specifier', 'struct_specifier',
  'union_specifier', 'enum_specifier',
]);

function isTypeNode(node) {
  return TYPE_NODE_TYPES.has(node.type);
}

class CfgBuilder {
  constructor(rng, exitId) {
    this.rng     = rng;
    this.exitId  = exitId;
    this.blocks  = [];
    this._contextStack = [];
    this.hasGoto = false;
    this.maxBlocks = 300;
    this.hoistedDecls  = [];
    this._declaredNames = new Set();
  }

  _newId()  { return newStateId(this.rng); }
  _newBlock(id) {
    const b = new BasicBlock(id || this._newId());
    this.blocks.push(b);
    return b;
  }

  _pushLoop(breakId, continueId) {
    this._contextStack.push({ kind: 'loop', breakId, continueId });
  }
  _pushSwitch(breakId) {
    this._contextStack.push({ kind: 'switch', breakId });
  }
  _pop() { this._contextStack.pop(); }

  _topBreakId() {
    for (let i = this._contextStack.length - 1; i >= 0; i--) {
      return this._contextStack[i].breakId;
    }
    return this.exitId;
  }
  _topContinueId() {
    for (let i = this._contextStack.length - 1; i >= 0; i--) {
      if (this._contextStack[i].kind === 'loop')
        return this._contextStack[i].continueId;
    }
    return this.exitId;
  }

  /**
   * Process a declaration node: hoist the type declaration,
   * return assignment statements to emit into the current block.
   */
  _hoistDeclaration(declNode) {
    // Collect ALL type tokens (e.g. "volatile", "unsigned", "int") into one string
    const typeParts = [];
    for (let i = 0; i < declNode.namedChildCount; i++) {
      const child = declNode.namedChild(i);
      if (isTypeNode(child)) typeParts.push(child.text);
    }
    const baseType = typeParts.length ? typeParts.join(' ') : 'int';

    const assignments = [];

    for (let i = 0; i < declNode.namedChildCount; i++) {
      const child = declNode.namedChild(i);
      if (isTypeNode(child)) continue;  // skip type nodes

      if (child.type === 'array_declarator') {
        // Fixed-size arrays: hoist to function scope so they are accessible
        // from all case blocks, not just the case block where they are declared.
        // VLAs (non-literal size) can't be safely hoisted because the size
        // variable may not be computed yet at function entry — emit verbatim.
        const sizeNode = child.childForFieldName('size');
        const isFixed  = !sizeNode || sizeNode.type === 'number_literal';
        const idNode   = child.childForFieldName('declarator') || child.namedChild(0);
        const arrName  = (idNode && idNode.text) || child.text.replace(/\[.*/, '').trim();
        if (isFixed && !this._declaredNames.has(arrName)) {
          this.hoistedDecls.push(`${baseType} ${child.text};`);
          this._declaredNames.add(arrName);
        } else if (!isFixed) {
          assignments.push(`${baseType} ${child.text};`);
        }
        continue;
      }

      if (child.type === 'init_declarator') {
        const nameNode  = child.childForFieldName('declarator');
        const valueNode = child.childForFieldName('value');

        // Array declarators (int arr[] = {...}) can't be split into
        // declaration + assignment in C (arrays are not assignable).
        // Hoist the ENTIRE declaration (with initializer) to function scope
        // so it is accessible from all case blocks.
        if (nameNode && (nameNode.type === 'array_declarator' ||
                         nameNode.text.includes('['))) {
          const idNode  = nameNode.type === 'array_declarator'
            ? (nameNode.childForFieldName('declarator') || nameNode.namedChild(0))
            : null;
          const rawName = nameNode.text.replace(/\[.*/, '').trim();
          const arrName = (idNode && idNode.text) || rawName;
          if (!this._declaredNames.has(arrName)) {
            this.hoistedDecls.push(`${baseType} ${child.text};`);
            this._declaredNames.add(arrName);
          }
          continue;
        }

        // Pointer declarators: nameNode.text is "*p" but we need bare "p" for the
        // assignment (p = val), while the hoisted declaration needs the full "*p" form.
        if (nameNode && nameNode.type === 'pointer_declarator') {
          let inner = nameNode;
          while (inner && inner.type === 'pointer_declarator') {
            inner = inner.childForFieldName('declarator') || inner.namedChild(0);
          }
          const ptrNm = inner ? inner.text : nameNode.text.replace(/^\*+/, '');
          const vl = valueNode ? valueNode.text : 'NULL';
          if (!this._declaredNames.has(ptrNm)) {
            this.hoistedDecls.push(`${baseType} ${nameNode.text};`);
            this._declaredNames.add(ptrNm);
          }
          assignments.push(`${ptrNm} = ${vl};`);
          continue;
        }

        const nm = nameNode ? nameNode.text : child.text;
        const vl = valueNode ? valueNode.text : '0';

        // Struct/array aggregate initializers (value starts with '{') cannot be
        // split into hoist + assignment: `ops = { A, B }` is invalid C without a
        // compound literal. Hoist the entire declaration with its initializer.
        if (vl.trim().startsWith('{')) {
          if (!this._declaredNames.has(nm)) {
            this.hoistedDecls.push(`${baseType} ${child.text};`);
            this._declaredNames.add(nm);
          }
          continue;
        }

        const isStaticLike = /\b(static|volatile|const)\b/.test(baseType);
        if (isStaticLike) {
          // Keep static/volatile/const initializers in the declaration —
          // splitting into hoist + assignment would re-init on every pass.
          if (!this._declaredNames.has(nm)) {
            this.hoistedDecls.push(`${baseType} ${nm} = ${vl};`);
            this._declaredNames.add(nm);
          }
        } else {
          if (!this._declaredNames.has(nm)) {
            this.hoistedDecls.push(`${baseType} ${nm};`);
            this._declaredNames.add(nm);
          }
          assignments.push(`${nm} = ${vl};`);
        }
        continue;
      }

      if (child.type === 'identifier') {
        const nm = child.text;
        if (!this._declaredNames.has(nm)) {
          this.hoistedDecls.push(`${baseType} ${nm};`);
          this._declaredNames.add(nm);
        }
        continue;
      }

      if (child.type === 'pointer_declarator') {
        const inner = child.namedChild(0);
        if (!inner) continue;
        if (inner.type === 'init_declarator') {
          const nameNode  = inner.childForFieldName('declarator');
          const valueNode = inner.childForFieldName('value');
          const nm = nameNode ? nameNode.text : inner.text;
          const vl = valueNode ? valueNode.text : 'NULL';
          if (!this._declaredNames.has(nm)) {
            this.hoistedDecls.push(`${baseType} *${nm};`);
            this._declaredNames.add(nm);
          }
          assignments.push(`${nm} = ${vl};`);
        } else {
          const nm = inner.text;
          if (!this._declaredNames.has(nm)) {
            this.hoistedDecls.push(`${baseType} *${nm};`);
            this._declaredNames.add(nm);
          }
        }
        continue;
      }

      // Fallback — only emit if it looks like an identifier (not a keyword)
      if (/^[a-zA-Z_]\w*$/.test(child.text) && !isTypeNode(child)) {
        if (!this._declaredNames.has(child.text)) {
          this.hoistedDecls.push(`${baseType} ${child.text};`);
          this._declaredNames.add(child.text);
        }
      }
    }

    return assignments;
  }

  // Returns true if any declaration in the subtree has an array size that is
  // NOT a numeric literal (i.e. a variable-length array, VLA).
  _hasVLA(node) {
    if (!node) return false;
    if (node.type === 'array_declarator') {
      const sz = node.childForFieldName('size');
      // No size (e.g. int arr[]) is handled by hoisting; only flag non-literal sizes.
      if (sz && sz.type !== 'number_literal') return true;
    }
    for (let i = 0; i < node.namedChildCount; i++) {
      if (this._hasVLA(node.namedChild(i))) return true;
    }
    return false;
  }

  build(compoundNode) {
    if (findAll(compoundNode, 'goto_statement').length > 0) {
      this.hasGoto = true;
      return null;
    }
    // VLAs cannot be safely hoisted to function scope; skip CFG for such functions.
    if (this._hasVLA(compoundNode)) return null;
    const entryBlock = this._newBlock();
    const lastBlock  = this._visitCompound(compoundNode, entryBlock);
    if (!lastBlock.isRet && !lastBlock.cond) lastBlock.next = this.exitId;
    return entryBlock;
  }

  _visitCompound(node, cur) {
    for (let i = 0; i < node.namedChildCount; i++) {
      cur = this._visitStmt(node.namedChild(i), cur);
      if (this.blocks.length > this.maxBlocks) return cur;
    }
    return cur;
  }

  _visitStmt(node, cur) {
    if (this.blocks.length > this.maxBlocks) return cur;
    const type = node.type;

    if (type === 'return_statement') {
      const exprNode = node.namedChild(0);
      cur.isRet = true;
      cur.retV  = exprNode ? exprNode.text : '';
      return this._newBlock();
    }

    if (type === 'break_statement') {
      cur.next = this._topBreakId();
      return this._newBlock();
    }

    if (type === 'continue_statement') {
      cur.next = this._topContinueId();
      return this._newBlock();
    }

    if (type === 'declaration') {
      const assignments = this._hoistDeclaration(node);
      for (const a of assignments) cur.stmts.push(a);
      return cur;
    }

    if (type === 'if_statement')      return this._visitIf(node, cur);
    if (type === 'while_statement')   return this._visitWhile(node, cur);
    if (type === 'for_statement')     return this._visitFor(node, cur);
    if (type === 'do_statement')      return this._visitDoWhile(node, cur);
    if (type === 'switch_statement')  return this._visitSwitch(node, cur);

    if (type === 'labeled_statement') {
      cur.stmts.push(node.text.trimEnd());
      return cur;
    }

    // Bare compound_statement (e.g. opaque-predicate block { volatile ... if ... }).
    // If it contains no break/continue we can safely emit it verbatim — inner
    // declarations remain correctly scoped and don't need hoisting.
    // If it does contain break/continue, recurse so we translate them.
    if (type === 'compound_statement') {
      if (!containsType(node, ['break_statement', 'continue_statement'])) {
        cur.stmts.push(node.text.trimEnd());
        return cur;
      }
      return this._visitCompound(node, cur);
    }

    // expression_statement, etc.
    cur.stmts.push(node.text.trimEnd());
    return cur;
  }

  _visitIf(node, cur) {
    const cond      = node.childForFieldName('condition');
    const thenNode  = node.childForFieldName('consequence');
    const elseNode  = node.childForFieldName('alternative');

    const S_THEN  = this._newId();
    const S_MERGE = this._newId();
    const S_ELSE  = elseNode ? this._newId() : S_MERGE;

    cur.cond = cond.text;
    cur.yes  = S_THEN;
    cur.no   = S_ELSE;

    const thenEntry = this._newBlock(S_THEN);
    const thenLast  = this._visitBodyOrStmt(thenNode, thenEntry);
    if (!thenLast.isRet && !thenLast.cond) thenLast.next = S_MERGE;

    if (elseNode) {
      const elseBody  = elseNode.namedChild(0) || elseNode;
      const elseEntry = this._newBlock(S_ELSE);
      const elseLast  = this._visitBodyOrStmt(elseBody, elseEntry);
      if (!elseLast.isRet && !elseLast.cond) elseLast.next = S_MERGE;
    }

    return this._newBlock(S_MERGE);
  }

  _visitWhile(node, cur) {
    const cond     = node.childForFieldName('condition');
    const bodyNode = node.childForFieldName('body');

    const S_COND  = this._newId();
    const S_BODY  = this._newId();
    const S_AFTER = this._newId();

    cur.next = S_COND;
    const condBlock = this._newBlock(S_COND);
    condBlock.cond = cond.text;
    condBlock.yes  = S_BODY;
    condBlock.no   = S_AFTER;

    this._pushLoop(S_AFTER, S_COND);
    const bodyEntry = this._newBlock(S_BODY);
    const bodyLast  = this._visitBodyOrStmt(bodyNode, bodyEntry);
    if (!bodyLast.isRet && !bodyLast.cond) bodyLast.next = S_COND;
    this._pop();

    return this._newBlock(S_AFTER);
  }

  _visitFor(node, cur) {
    const initNode = node.childForFieldName('initializer');
    const condNode = node.childForFieldName('condition');
    const updNode  = node.childForFieldName('update');
    const bodyNode = node.childForFieldName('body');

    if (initNode) {
      if (initNode.type === 'declaration') {
        const assignments = this._hoistDeclaration(initNode);
        for (const a of assignments) cur.stmts.push(a);
      } else {
        let initText = initNode.text.trimEnd();
        if (!initText.endsWith(';')) initText += ';';
        cur.stmts.push(initText);
      }
    }

    const S_COND  = this._newId();
    const S_BODY  = this._newId();
    const S_INC   = this._newId();
    const S_AFTER = this._newId();

    cur.next = S_COND;
    const condBlock = this._newBlock(S_COND);
    condBlock.cond  = condNode ? condNode.text : '1';
    condBlock.yes   = S_BODY;
    condBlock.no    = S_AFTER;

    this._pushLoop(S_AFTER, S_INC);
    const bodyEntry = this._newBlock(S_BODY);
    const bodyLast  = this._visitBodyOrStmt(bodyNode, bodyEntry);
    if (!bodyLast.isRet && !bodyLast.cond) bodyLast.next = S_INC;
    this._pop();

    const incBlock = this._newBlock(S_INC);
    if (updNode) {
      let updText = updNode.text.trimEnd();
      if (!updText.endsWith(';')) updText += ';';
      incBlock.stmts.push(updText);
    }
    incBlock.next = S_COND;

    return this._newBlock(S_AFTER);
  }

  _visitDoWhile(node, cur) {
    const bodyNode = node.childForFieldName('body');
    const condNode = node.childForFieldName('condition');

    const S_BODY  = this._newId();
    const S_COND  = this._newId();
    const S_AFTER = this._newId();

    cur.next = S_BODY;

    this._pushLoop(S_AFTER, S_COND);
    const bodyEntry = this._newBlock(S_BODY);
    const bodyLast  = this._visitBodyOrStmt(bodyNode, bodyEntry);
    if (!bodyLast.isRet && !bodyLast.cond) bodyLast.next = S_COND;
    this._pop();

    const condBlock = this._newBlock(S_COND);
    condBlock.cond  = condNode.text;
    condBlock.yes   = S_BODY;
    condBlock.no    = S_AFTER;

    return this._newBlock(S_AFTER);
  }

  _visitSwitch(node, cur) {
    const S_AFTER = this._newId();
    this._pushSwitch(S_AFTER);
    cur.stmts.push(node.text.trimEnd());
    this._pop();
    cur.next = S_AFTER;
    return this._newBlock(S_AFTER);
  }

  _visitBodyOrStmt(node, cur) {
    if (!node) return cur;
    if (node.type === 'compound_statement') {
      return this._visitCompound(node, cur);
    }
    return this._visitStmt(node, cur);
  }
}

module.exports = { CfgBuilder, newStateId };
