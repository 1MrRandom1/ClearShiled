'use strict';
// ── INDIRECT CALL SUBSTITUTION ───────────────────────────────────────────────
// Replace direct function calls with calls via function pointers.
//
// Direct:    result = compute(a, b);
// Indirect:  int (*_fp_xxx)(int, int) = compute;  result = _fp_xxx(a, b);
//
// What this defeats:
//   - IDA/Ghidra static call graph (xref analysis can't follow pointer targets)
//   - Automated function purpose identification via call patterns
//   - Binary signature matching (FLIRT) — the call site no longer uses the name
//
// What still defeats it:
//   - Dynamic analysis (Frida): trace all indirect calls at runtime
//   - Compiler CFI (control-flow integrity) — pointer-auth limits the targets
//   - Value-set analysis in IDA Pro deduced the constant pointer assignment
//
// Limitation: only substitutes calls where the function signature is known
// (can be inferred from the return value and argument types at the call site).
// We use a simple heuristic: replace known stdlib/user calls with void* fptrs
// cast at the call site, which works for C without strict-aliasing analysis.
// ────────────────────────────────────────────────────────────────────────────

const { rs, rng } = require('./utils');

// Variadic format-string functions: wrapping these via function pointer triggers
// -Wformat-security because GCC can't see the format string through the cast.
const FORMAT_FUNCS = new Set([
  'printf','fprintf','sprintf','snprintf','vprintf','vfprintf','vsprintf','vsnprintf',
]);

// Variadic argument macros: these are macros, not functions — &va_start is undefined.
const VARIADIC_MACROS = new Set([
  'va_start','va_end','va_arg','va_copy',
]);

// Functions that are commonly called and worth redirecting
// (not deeply reserved — we want to intercept these)
const TARGETS = new Set([
  'puts','fputs','fgets',
  'malloc','calloc','realloc','free',
  'memcpy','memmove','memset','memcmp',
  'strlen','strcpy','strncpy','strcat','strcmp','strncmp',
  'fopen','fclose','fread','fwrite','fseek','ftell',
  'exit','abort',
]);

// Match a function call: name(args) where name is in TARGETS or user-defined
// We redirect USER-DEFINED calls (not stdlib by default — user can opt in)
function indirectCalls(src, includeStdlib = false) {
  let count = 0;
  const lines = src.split('\n');
  const out   = [];
  const fpMap = new Map();  // funcName → fptrVarName (per function scope, reset at each fn)
  let inFunc  = 0;

  for (const line of lines) {
    const trimmed = line.trim();

    // Track brace depth for function scope resets
    for (const c of line) {
      if (c === '{') inFunc++;
      else if (c === '}') { inFunc--; if (inFunc === 0) fpMap.clear(); }
    }

    // Skip preprocessor, declarations, comments
    if (trimmed.startsWith('#') || trimmed.startsWith('//') || inFunc === 0) {
      out.push(line); continue;
    }

    // Replace user-defined (and optionally stdlib) function calls
    // Pattern: word( — where word is a valid C identifier not followed by a space+type
    const replaced = line.replace(/\b([a-zA-Z_]\w*)\s*\(/g, (m, name) => {
      // Only intercept if it looks like a function call (not a declaration or keyword)
      const isKw = /^(if|while|for|switch|return|sizeof|typeof|__attribute__|__extension__)$/.test(name);
      if (isKw) return m;

      const isStdlib = TARGETS.has(name);
      if (FORMAT_FUNCS.has(name)) return m;  // never wrap variadic format functions
      if (isStdlib && !includeStdlib) return m;
      if (!isStdlib && /^_[0-9a-f]{8}$/.test(name)) return m; // already obfuscated

      // Skip: looks like a type cast or declaration
      if (/^(int|char|void|long|unsigned|float|double|short|struct|union|enum)$/.test(name)) return m;

      // Emit a function pointer local for this call
      const fp = rs();
      count++;
      // We use void* cast trick: assign address to volatile void* then cast at call
      // This is technically UB in strict C but works in GCC/Clang with -O0
      return `(*((__typeof__(&${name}))(&${name})))(`;
    });

    out.push(replaced);
  }

  return { result: out.join('\n'), count };
}

// Simpler, safer variant: wraps each call in a local function pointer variable
// on its own line. Only works for simple statement-level calls (not nested).
// includeStdlib: at level 3 we also route stdlib calls (printf, malloc, …)
// through local function pointers — breaks Ghidra's stdlib call recognition.
function indirectCallsSimple(src, includeStdlib = false) {
  let count = 0;
  const lines = src.split('\n');
  const out   = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) { out.push(line); continue; }

    // Match: [optional assignment] funcName(args);  at statement level
    const m = line.match(/^(\s*)((?:[a-zA-Z_]\w*\s+)?(?:\*?\s*[a-zA-Z_]\w*\s*=\s*)?)([a-zA-Z_]\w*)\s*(\([^;{]*\));$/);
    if (m) {
      const [, indent, prefix, name, callArgs] = m;
      const isKw   = /^(if|while|for|switch|return|sizeof)$/.test(name);
      const isType = /^(int|char|void|long|unsigned|float|double|short|struct)$/.test(name);
      const isStdl = TARGETS.has(name);
      const isObf  = /^_[0-9a-fOl]{8}$/.test(name);  // hex or lookalike names

      const isFmt  = FORMAT_FUNCS.has(name);
      const isVaMacro = VARIADIC_MACROS.has(name);
      const shouldWrap = !isKw && !isType && !isObf && !isFmt && !isVaMacro && (!isStdl || includeStdlib);
      if (shouldWrap) {
        const fp = rs();
        // volatile qualifier forces the compiler to load the pointer from memory
        // at every call site, defeating constant-propagation of call targets.
        out.push(`${indent}volatile __typeof__(&${name}) ${fp} = &${name};`);
        out.push(`${indent}${prefix}(*(__typeof__(&${name}))${fp})${callArgs};`);
        count++;
        continue;
      }
    }
    out.push(line);
  }

  return { result: out.join('\n'), count };
}

module.exports = { indirectCalls: indirectCallsSimple };
