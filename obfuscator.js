'use strict';

// ═══════════════════════════════════════════════════════════════════════════════
// C CODE OBFUSCATION ENGINE
// Techniques:
//   - CFG Flattening     (Laszlo & Kiss 2009, Junod et al. OLLVM 2015)
//   - Mixed Boolean Arith (Zhou, Main, Gu, Johnson 2007)
//   - Stack String Build  (defeats FLOSS / string extractors)
//   - Variable Splitting  (Collberg, Thomborson, Low 1997)
//   - Symbol Renaming
//   - Junk Function Inject
//   - Bogus Param Inject
//   - Anti-debug Headers
// ═══════════════════════════════════════════════════════════════════════════════

// ── RNG (xorshift32) ────────────────────────────────────────────────────────
let _seed = Date.now();
function rng() {
  _seed = Math.imul(_seed ^ (_seed >>> 15), 0x2c1b3c6d) | 0;
  _seed = Math.imul(_seed ^ (_seed >>> 12), 0x297a2d39) | 0;
  return (_seed ^ (_seed >>> 15)) >>> 0;
}
function rh(n = 8) {
  let r = '';
  for (let i = 0; i < n; i++) r += '0123456789abcdef'[rng() % 16];
  return r;
}
function rs() { return '_' + rh(8); }
function stateId() {
  let h = (rng() ^ 0x45d9f3b) >>> 0;
  h = Math.imul((h >> 16) ^ h, 0x45d9f3b) >>> 0;
  h = Math.imul((h >> 16) ^ h, 0x45d9f3b) >>> 0;
  return '0x' + (((h >> 16) ^ h) >>> 0).toString(16).toUpperCase().padStart(8, '0') + 'U';
}

// ── HELPERS ─────────────────────────────────────────────────────────────────
function matchBrace(s, start) {
  let d = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === '{') d++;
    else if (s[i] === '}') { if (--d === 0) return i; }
  }
  return -1;
}
function matchParen(s, start) {
  let d = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === '(') d++;
    else if (s[i] === ')') { if (--d === 0) return i; }
  }
  return -1;
}
function stripComments(src) {
  let r = '', i = 0;
  while (i < src.length) {
    if (src[i] === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (src[i] === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i - 1] === '*' && src[i] === '/')) i++;
      i++;
      continue;
    }
    r += src[i++];
  }
  return r;
}

// ── SYMBOL RENAMER ───────────────────────────────────────────────────────────
const RESERVED = new Set([
  'auto','break','case','char','const','continue','default','do','double',
  'else','enum','extern','float','for','goto','if','inline','int','long',
  'register','return','short','signed','sizeof','static','struct','switch',
  'typedef','union','unsigned','void','volatile','while','main','NULL','EOF',
  'TRUE','FALSE','printf','scanf','malloc','calloc','realloc','free','strlen',
  'strcpy','strncpy','strcat','strcmp','strncmp','sprintf','snprintf','fprintf',
  'fopen','fclose','fread','fwrite','feof','fgets','fputs','puts','gets',
  'getchar','putchar','exit','abort','memcpy','memmove','memset','memcmp',
  'abs','rand','srand','time','FILE','size_t',
  'int8_t','int16_t','int32_t','int64_t','uint8_t','uint16_t','uint32_t','uint64_t',
  'DWORD','BOOL','BYTE','WORD','HANDLE','HWND','HINSTANCE','LPSTR','LPCSTR','WINAPI',
  'stdin','stdout','stderr','include','define','ifdef','ifndef','endif','elif','pragma'
]);

function renameSymbols(src) {
  const map = new Map();
  let count = 0;
  const lines = src.split('\n');
  const processed = lines.map(line => {
    if (line.trim().startsWith('#')) return line;
    return line.replace(/\b([a-zA-Z_][a-zA-Z0-9_]{1,})\b/g, (m, id) => {
      if (RESERVED.has(id) || /^[A-Z_][A-Z0-9_]+$/.test(id)) return m;
      if (!map.has(id)) { map.set(id, rs()); count++; }
      return map.get(id);
    });
  });
  return { src: processed.join('\n'), map, count };
}

// ── CFG FLATTENING ───────────────────────────────────────────────────────────
// Reference: Laszlo & Kiss (2009), Junod et al. OLLVM (2015)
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

function flattenCFG(body) {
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
      if (/^(int|char|unsigned|long|short|float|double|void\s*\*)\s+[a-zA-Z_]/.test(t) && !/^(if|while|for)/.test(t)) {
        cur.stmts.push(t); continue;
      }
      if (/^return(\s|;)/.test(t)) {
        const val = t.replace(/^return\s*/, '').replace(/;$/, '').trim();
        cur.isRet = true; cur.retV = val;
        cur = mkBlock(); continue;
      }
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
      cur.stmts.push(t);
    }
    return cur;
  }

  const S_ENTRY = stateId();
  const entryBlock = mkBlock(S_ENTRY);
  const last = processStmts(splitStmts('{' + body + '}'), entryBlock);
  if (!last.isRet && !last.branch) last.next = S_EXIT;

  let code = `unsigned ${sv} = ${S_ENTRY};\nint ${rv} = 0;\nwhile (1) {\n  switch (${sv}) {\n`;
  for (const b of blocks) {
    code += `    case ${b.id}: {\n`;
    for (const s of b.stmts) code += `      ${s}\n`;
    if (b.isRet)        code += `      ${rv} = (${b.retV || '0'}); ${sv} = ${S_EXIT}; break;\n`;
    else if (b.branch)  code += `      ${sv} = (${b.branch.cond}) ? ${b.branch.yes} : ${b.branch.no}; break;\n`;
    else if (b.next)    code += `      ${sv} = ${b.next}; break;\n`;
    else                code += `      break;\n`;
    code += `    }\n`;
  }
  code += `    case ${S_EXIT}: default: return ${rv};\n  }\n}`;
  return { code, blockCount: cfgCount };
}

// ── MIXED BOOLEAN ARITHMETIC ─────────────────────────────────────────────────
// Reference: Zhou, Main, Gu, Johnson (2007) — identities over Z/2^n
function mbaSub(op, a, b) {
  if (op === '+') return `((${a}) ^ (${b})) + ((${a}) & (${b})) * 2`;
  if (op === '-') return `((${a}) ^ (~(${b}))) + ((${a}) | (~(${b}))) * 2 + 1`;
  if (op === '|') return `((${a}) ^ (${b})) + ((${a}) & (${b}))`;
  if (op === '^') return `((${a}) + (${b})) - ((${a}) & (${b})) * 2`;
  if (op === '&') return `((${a}) + (${b}) - ((${a}) | (${b})))`;
  return `(${a} ${op} ${b})`;
}

// Apply MBA once per line (degree-1); degree-N = chain N times
function applyMBA(line, degree = 1) {
  if (line.trim().startsWith('#')) return line;
  let result = line;
  for (let d = 0; d < degree; d++) {
    result = result.replace(
      /\(([a-zA-Z_]\w*)\s*([\+\-\|\^\&])\s*([a-zA-Z_]\w*)\)/g,
      (_, a, op, b) => ['+', '-', '|', '^', '&'].includes(op) ? '(' + mbaSub(op, a, b) + ')' : _
    );
    result = result.replace(
      /\b(\d+)\s*([\+\-\|\^\&])\s*([a-zA-Z_]\w*)\b/g,
      (_, a, op, b) => ['+', '-', '|', '^', '&'].includes(op) ? '(' + mbaSub(op, a, b) + ')' : _
    );
    result = result.replace(
      /\b([a-zA-Z_]\w*)\s*([\+\-\|\^\&])\s*(\d+)\b/g,
      (_, a, op, b) => ['+', '-', '|', '^', '&'].includes(op) ? '(' + mbaSub(op, a, b) + ')' : _
    );
  }
  return result;
}

// ── STACK STRING BUILDING ────────────────────────────────────────────────────
// No string in .rodata — defeats FLOSS, strings tool, hex editors
function stackifyStrings(src) {
  let count = 0;
  const result = src.replace(/"((?:[^"\\]|\\.)*)"/g, (match, str) => {
    if (str.includes('%') || str.length === 0) return match;
    count++;
    const n = rs();
    let chars = '';
    for (let i = 0; i < str.length; i++) chars += `${n}[${i}] = ${str.charCodeAt(i)}; `;
    chars += `${n}[${str.length}] = 0;`;
    return `({ char ${n}[${str.length + 1}]; ${chars} ${n}; })`;
  });
  return { result, count };
}

// ── VARIABLE SPLITTING ───────────────────────────────────────────────────────
// Reference: Collberg, Thomborson, Low (1997)
// x  →  (a XOR b)  where a = x XOR key, b = key
function splitVariables(funcBody) {
  let result = funcBody;
  const splitMap = new Map();
  result = result.replace(
    /\b(int|long|unsigned)\s+([a-zA-Z_]\w*)\s*=\s*(-?\d+)\s*;/g,
    (m, type, name, val) => {
      const v = parseInt(val), a = rs(), b = rs(), key = rng() & 0xFFFF;
      splitMap.set(name, { a, b });
      return `${type} ${a} = ${(v ^ key) >>> 0}; ${type} ${b} = ${key};`;
    }
  );
  splitMap.forEach(({ a, b }, name) => {
    const re = new RegExp(`\\b${name}\\b`, 'g');
    result = result.replace(re, `((${a}) ^ (${b}))`);
  });
  return { code: result, count: splitMap.size };
}

// ── JUNK FUNCTION INJECTION ──────────────────────────────────────────────────
function genJunkFunctions(n = 4) {
  const ops = ['+', '-', '^', '|', '&', '*'];
  let code = '\n/* junk functions */\n';
  for (let i = 0; i < n; i++) {
    const fn = rs(), p1 = rs(), p2 = rs(), r = rs();
    const op = ops[rng() % ops.length];
    code += `static __attribute__((unused)) int ${fn}(int ${p1}, int ${p2}) {\n`;
    code += `  volatile int ${r} = (${p1} ${op} ${p2}); return ${r};\n}\n`;
  }
  return code;
}

// ── FUNCTION FINDER ──────────────────────────────────────────────────────────
function findFunctions(src) {
  const fns = [];
  const re = /\b((?:static\s+)?(?:inline\s+)?(?:int|void|char|long|short|unsigned|double|float)(?:\s*\*)?)\s+([a-zA-Z_]\w*)\s*\([^)]*\)\s*\{/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const bodyStart = m.index + m[0].length - 1;
    const bodyEnd = matchBrace(src, bodyStart);
    if (bodyEnd === -1) continue;
    fns.push({
      start: m.index, end: bodyEnd,
      sig: m[0].slice(0, -1).trim(),
      body: src.slice(bodyStart + 1, bodyEnd),
      name: m[2]
    });
  }
  return fns;
}

// ── MAIN PIPELINE ────────────────────────────────────────────────────────────
function obfuscate(src, opts = {}, level = 2) {
  _seed = Date.now() ^ (Math.random() * 0xFFFFFF | 0); // reseed for each run

  const defaults = {
    cfg: true, mba: true, stk: true, vsplit: true,
    rename: true, junk: true, param: true, adbg: true,
    mba_degree: level === 3 ? 3 : 1
  };
  opts = { ...defaults, ...opts };

  const techniques = [], skipped = [];
  const stats = { blocks: 0, mbaOps: 0, strings: 0, vsplit: 0, renamed: 0 };

  let result = stripComments(src);
  let header = `/* [OBF v3.0 | ${new Date().toISOString().slice(0, 10)}] */\n`;

  // 1. Anti-debug
  if (opts.adbg) {
    header += `#ifdef _MSC_VER\n#pragma optimize("", off)\n#endif\n`;
    header += `static volatile unsigned ${rs()} = 0xDEADC0DEU;\n`;
    header += `static volatile unsigned ${rs()} = 0xC0DEBABEU;\n`;
    techniques.push('Anti-debug / anti-optimizer markers');
  } else skipped.push('Anti-debug markers');

  // 2. Junk functions
  if (opts.junk) {
    header += genJunkFunctions(level === 3 ? 6 : 3);
    techniques.push('Junk function injection');
  } else skipped.push('Junk functions');

  // 3. Stack strings
  if (opts.stk) {
    const { result: r, count } = stackifyStrings(result);
    result = r; stats.strings = count;
    techniques.push(`Stack string building (${count} strings — defeats FLOSS)`);
  } else skipped.push('Stack string building');

  // 4. Bogus params
  if (opts.param) {
    result = result.replace(
      /\b(int|void|char|long)\s+([a-zA-Z_]\w*)\s*\(([^)]+)\)\s*\{/g,
      (m, ret, name, params) => name === 'main' ? m : `${ret} ${name}(${params}, volatile int ${rs()}) {`
    );
    techniques.push('Bogus parameter injection');
  } else skipped.push('Bogus param injection');

  // 5. CFG flattening
  if (opts.cfg) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      if (fn.name === 'main' && level < 3) return;
      try {
        const { code, blockCount } = flattenCFG(fn.body);
        stats.blocks += blockCount;
        result = result.slice(0, fn.start) + fn.sig + ' {\n' + code + '\n}\n' + result.slice(fn.end + 1);
      } catch (e) { /* skip unparseable functions */ }
    });
    techniques.push(`CFG flattening — ${stats.blocks} basic blocks, hash-based state IDs`);
  } else skipped.push('CFG flattening');

  // 6. Variable splitting
  if (opts.vsplit) {
    const fns = findFunctions(result);
    [...fns].sort((a, b) => b.start - a.start).forEach(fn => {
      const { code, count } = splitVariables(fn.body);
      stats.vsplit += count;
      result = result.slice(0, fn.start) + fn.sig + ' {\n' + code + '\n}\n' + result.slice(fn.end + 1);
    });
    if (stats.vsplit > 0) techniques.push(`Variable splitting — ${stats.vsplit} vars → XOR pairs`);
    else skipped.push('Variable splitting (no simple int literals found)');
  } else skipped.push('Variable splitting');

  // 7. MBA transformation
  if (opts.mba) {
    const deg = opts.mba_degree || 1;
    let ops = 0;
    const before = result;
    result = result.split('\n').map(line => {
      const transformed = applyMBA(line, deg);
      if (transformed !== line) ops++;
      return transformed;
    }).join('\n');
    stats.mbaOps = ops;
    techniques.push(`MBA transforms — ${ops} ops, degree-${deg} (Zhou et al. 2007)`);
  } else skipped.push('MBA transforms');

  // 8. Symbol renaming
  if (opts.rename) {
    const { src: renamed, count } = renameSymbols(result);
    result = renamed; stats.renamed = count;
    techniques.push(`Symbol renaming — ${count} identifiers`);
  } else skipped.push('Symbol renaming');

  // 9. MAX: compress whitespace
  if (level === 3) {
    result = result.split('\n').map(l => l.trimEnd()).filter(l => l.trim() !== '').join('\n');
  }

  const finalCode = header + result;
  const strength = Math.min(100,
    techniques.length * 8 +
    (stats.blocks > 0 ? 20 : 0) +
    (stats.mbaOps > 0 ? 15 : 0) +
    (stats.strings > 0 ? 12 : 0) +
    (stats.vsplit > 0 ? 8 : 0) +
    level * 4
  );

  return {
    code: finalCode,
    techniques,
    skipped,
    stats,
    strength,
    originalSize: src.length,
    obfuscatedSize: finalCode.length,
    timestamp: new Date().toISOString()
  };
}

module.exports = { obfuscate };
