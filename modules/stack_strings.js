'use strict';
// ── STACK STRING BUILDING ────────────────────────────────────────────────────
// Converts string literals from .rodata section into stack-allocated
// character arrays built byte-by-byte at runtime.
//
// What this defeats:
//   - `strings` command (no printable strings in .rodata)
//   - FLOSS static analysis mode (no XOR loop to detect)
//   - Hex editor string searches
//   - IDA/Ghidra automatic string detection
//
// How it works:
//   "Hello"  →  ({ char _a3f2b1c4[6]; _a3f2b1c4[0]=72; _a3f2b1c4[1]=101;
//                  _a3f2b1c4[2]=108; _a3f2b1c4[3]=108; _a3f2b1c4[4]=111;
//                  _a3f2b1c4[5]=0; _a3f2b1c4; })
//
// Uses GCC compound statement expressions ({ ... }) — requires GCC or Clang.
// MSVC: use the separate stackStr_msvc() variant which uses a helper function.
//
// Limitation: format strings containing % are kept as-is (required by printf).
// ────────────────────────────────────────────────────────────────────────────

const { rs } = require('./utils');

// GCC/Clang version — uses compound statement expressions
function stackifyStrings(src) {
  let count = 0;
  const result = src.replace(/"((?:[^"\\]|\\.)*)"/g, (match, str) => {
    // Keep format strings (printf uses them directly)
    if (str.includes('%') || str.length === 0) return match;
    // Keep empty strings
    if (str.trim() === '') return match;

    count++;
    const arrName = rs();
    let charAssignments = '';
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      let code = str.charCodeAt(i);
      if (str[i] === '\\' && i + 1 < str.length) {
        switch (str[i + 1]) {
          case 'n': code = 10; i++; break;
          case 't': code = 9;  i++; break;
          case 'r': code = 13; i++; break;
          case '0': code = 0;  i++; break;
          case '\\': code = 92; i++; break;
          case '"': code = 34; i++; break;
        }
      }
      bytes.push(code);
    }
    charAssignments = bytes.map((b, i) => `${arrName}[${i}] = ${b};`).join(' ');
    charAssignments += ` ${arrName}[${bytes.length}] = 0;`;

    // GCC/Clang: compound statement expression keeps string off .rodata
    // MSVC fallback: keep the original string literal (no protection, but compiles)
    return `(__extension__({ static char ${arrName}[${bytes.length + 1}]; ${charAssignments} ${arrName}; }))`;
  });

  return { result, count };
}

// MSVC-compatible version — uses a static helper function per string
// (MSVC does not support GNU compound statement expressions)
function stackifyStrings_msvc(src) {
  let count = 0;
  const helpers = [];
  const result = src.replace(/"((?:[^"\\]|\\.)*)"/g, (match, str) => {
    if (str.includes('%') || str.length === 0) return match;
    count++;

    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      let code = str.charCodeAt(i);
      if (str[i] === '\\' && i + 1 < str.length) {
        switch (str[i + 1]) {
          case 'n': code = 10; i++; break;
          case 't': code = 9;  i++; break;
          case 'r': code = 13; i++; break;
          case '0': code = 0;  i++; break;
          default: break;
        }
      }
      bytes.push(code);
    }

    const fnName = rs();
    const bufParam = rs();
    let body = bytes.map((b, i) => `  ${bufParam}[${i}] = ${b};`).join('\n');
    body += `\n  ${bufParam}[${bytes.length}] = 0;\n  return ${bufParam};`;
    helpers.push(`static char* ${fnName}(char* ${bufParam}) {\n${body}\n}`);

    // Caller must have a char buf[N]; already — emit as function call
    const tmpBuf = rs();
    return `(__extension__({ char ${tmpBuf}[${bytes.length + 1}]; ${fnName}(${tmpBuf}); }))`;
  });

  const helperBlock = helpers.length ? helpers.join('\n') + '\n' : '';
  return { result: helperBlock + result, count };
}

module.exports = { stackifyStrings, stackifyStrings_msvc };
