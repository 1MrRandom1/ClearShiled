'use strict';
// ── CFG FLATTENING ───────────────────────────────────────────────────────────
// Reference: Laszlo & Kiss (2009) "Obfuscating C++ programs via control flow
//            flattening"
//            Junod, Rinaldini, Wehrli, Michielin (2015) OLLVM
//
// Algorithm:
//   1. Parse function body into basic blocks at CF boundaries (if/while/for)
//   2. Assign each block a hash-based state ID (looks like a constant)
//   3. Wrap everything in: while(1) { switch(state) { case ID: { ... } } }
//   4. Control flow becomes: state = next_id; break;
//   5. Branches become: state = (cond) ? then_id : else_id; break;
//
// What this defeats:
//   - Direct decompiler control flow graph reconstruction
//   - Simple deflat scripts (hash IDs don't follow sequential pattern)
// ────────────────────────────────────────────────────────────────────────────

const { rs, stateId, matchBrace, matchParen } = require('./utils');

function splitStmts(body) {
  const out = [];
  let i = 0, start = 0, bd = 0, pd = 0, inS = false, esc = false;
  while (i < body.length) {
    const c = body[i];
    if (esc) { esc = false; i++; continue; }
    if (c === '\\') { esc = true; i++; continue; }
    if (c === '"' && pd === 0) { inS = !inS; i++; continue; }
    if (inS) { i++; continue; }
    if (c === '(') pd++;
    else if (c === ')') pd--;
    else if (c === '{') { bd++; if (bd === 1 && pd === 0) { i++; continue; } }
    else if (c === '}') {
      bd--;
      if (bd === 0 && pd === 0) {
        const s = body.slice(start, i).trim();
        if (s) out.push(s + '}');
        start = i + 1; i++; continue;
      }
    } else if (c === ';' && bd === 0 && pd === 0) {
      const s = body.slice(start, i + 1).trim();
      if (s) out.push(s);
      start = i + 1;
    }
    i++;
  }
  const rem = body.slice(start).trim();
  if (rem) out.push(rem);
  return out.filter(s => s.trim() !== '');
}

function parseIfStmt(s) {
  const pi = s.indexOf('(');
  const pe = matchParen(s, pi);
  const cond = s.slice(pi + 1, pe);
  let rest = s.slice(pe + 1).trim();
  let thenB = '', elseB = null;
  if (rest[0] === '{') {
    const e = matchBrace(rest, 0);
    thenB = rest.slice(1, e);
    rest = rest.slice(e + 1).trim();
  } else {
    const semi = rest.indexOf(';');
    thenB = rest.slice(0, semi + 1);
    rest = rest.slice(semi + 1).trim();
  }
  if (rest.startsWith('else')) {
    const ep = rest.slice(4).trim();
    if (ep[0] === '{') { const e = matchBrace(ep, 0); elseB = ep.slice(1, e); }
    else elseB = ep;
  }
  return { cond, thenB, elseB };
}

function parseWhile(s) {
  const pi = s.indexOf('(');
  const pe = matchParen(s, pi);
  const cond = s.slice(pi + 1, pe);
  let body = s.slice(pe + 1).trim();
  if (body[0] === '{') { const e = matchBrace(body, 0); body = body.slice(1, e); }
  return { cond, body };
}

function parseFor(s) {
  const pi = s.indexOf('(');
  const pe = matchParen(s, pi);
  const inner = s.slice(pi + 1, pe);
  const parts = inner.split(';');
  const init = parts[0] ? parts[0].trim() : '';
  const cond = parts[1] ? parts[1].trim() : '1';
  const inc  = parts[2] ? parts[2].trim() : '';
  let body = s.slice(pe + 1).trim();
  if (body[0] === '{') { const e = matchBrace(body, 0); body = body.slice(1, e); }
  return { init, cond, inc, body };
}

// Return true if body contains bare break/continue that would escape a loop
// (we can't safely flatten those without tracking loop exit targets)
function hasUnsafeJumps(body) {
  return /\b(break|continue)\b/.test(body);
}

function flattenCFG(body, retType) {
  if (hasUnsafeJumps(body)) return null;   // skip — would corrupt break/continue
  const isVoid = retType && /^void\b/.test(retType.trim());
  const sv = rs(), rv = rs(), S_EXIT = stateId();
  const blocks = [];
  let cfgCount = 0;

  function mkBlock(id) {
    id = id || stateId();
    const b = { id, stmts: [], next: null, branch: null, isRet: false, retV: '' };
    blocks.push(b); cfgCount++;
    return b;
  }

  function processStmts(stmtList, cur) {
    for (const st of stmtList) {
      const t = st.trim();

      // Declarations — emit directly
      if (/^(int|char|unsigned|long|short|float|double|void\s*\*)\s+[a-zA-Z_]/.test(t) && !/^(if|while|for)/.test(t)) {
        cur.stmts.push(t); continue;
      }

      // return → set return value and jump to exit
      if (/^return(\s|;)/.test(t)) {
        const val = t.replace(/^return\s*/, '').replace(/;$/, '').trim();
        cur.isRet = true; cur.retV = val;
        cur = mkBlock(); continue;
      }

      // if/else → condition block + then block + else block + merge block
      if (/^if\s*\(/.test(t)) {
        const { cond, thenB, elseB } = parseIfStmt(t);
        const S_THEN = stateId(), S_ELSE = elseB ? stateId() : null, S_MERGE = stateId();
        cur.branch = { cond, yes: S_THEN, no: S_ELSE || S_MERGE };
        const tb = mkBlock(S_THEN);
        processStmts(splitStmts('{' + thenB + '}'), tb);
        const lt = blocks[blocks.length - 1];
        if (!lt.isRet && !lt.branch) lt.next = S_MERGE;
        if (elseB) {
          const eb = mkBlock(S_ELSE);
          processStmts(splitStmts('{' + elseB + '}'), eb);
          const le = blocks[blocks.length - 1];
          if (!le.isRet && !le.branch) le.next = S_MERGE;
        }
        cur = mkBlock(S_MERGE); continue;
      }

      // while → condition block + body block (looping) + after block
      if (/^while\s*\(/.test(t)) {
        const { cond, body } = parseWhile(t);
        const S_COND = stateId(), S_BODY = stateId(), S_AFTER = stateId();
        cur.next = S_COND;
        const cb = mkBlock(S_COND);
        cb.branch = { cond, yes: S_BODY, no: S_AFTER };
        const bb = mkBlock(S_BODY);
        processStmts(splitStmts('{' + body + '}'), bb);
        const lb = blocks[blocks.length - 1];
        if (!lb.isRet && !lb.branch) lb.next = S_COND;
        cur = mkBlock(S_AFTER); continue;
      }

      // for → convert to while (init + while(cond){body;inc})
      if (/^for\s*\(/.test(t)) {
        const { init, cond, inc, body } = parseFor(t);
        if (init) cur.stmts.push(init + ';');
        const S_COND = stateId(), S_BODY = stateId(), S_AFTER = stateId();
        cur.next = S_COND;
        const cb = mkBlock(S_COND);
        cb.branch = { cond: cond || '1', yes: S_BODY, no: S_AFTER };
        const bb = mkBlock(S_BODY);
        processStmts(splitStmts('{' + body + '}'), bb);
        const lb = blocks[blocks.length - 1];
        if (!lb.isRet && !lb.branch) { if (inc) lb.stmts.push(inc + ';'); lb.next = S_COND; }
        cur = mkBlock(S_AFTER); continue;
      }

      // Regular statement
      cur.stmts.push(t);
    }
    return cur;
  }

  const S_ENTRY = stateId();
  const entryBlock = mkBlock(S_ENTRY);
  const last = processStmts(splitStmts('{' + body + '}'), entryBlock);
  if (!last.isRet && !last.branch) last.next = S_EXIT;

  // Emit switch-state machine
  const retDecl = isVoid ? '' : `  int ${rv} = 0;\n`;
  let code = `  unsigned ${sv} = ${S_ENTRY};\n${retDecl}  while (1) {\n    switch (${sv}) {\n`;
  for (const b of blocks) {
    code += `      case ${b.id}: {\n`;
    for (const s of b.stmts) code += `        ${s}\n`;
    if (b.isRet) {
      if (isVoid) code += `        ${sv} = ${S_EXIT}; break;\n`;
      else        code += `        ${rv} = (${b.retV || '0'}); ${sv} = ${S_EXIT}; break;\n`;
    } else if (b.branch) code += `        ${sv} = (${b.branch.cond}) ? ${b.branch.yes} : ${b.branch.no}; break;\n`;
    else if (b.next)     code += `        ${sv} = ${b.next}; break;\n`;
    else                 code += `        break;\n`;
    code += `      }\n`;
  }
  const exitReturn = isVoid ? 'return;' : `return ${rv};`;
  code += `      case ${S_EXIT}: default: ${exitReturn}\n    }\n  }`;
  return { code, blockCount: cfgCount };
}

module.exports = { flattenCFG };
