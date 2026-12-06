# ClearShield 2.0 — Engineering Implementation Plan

**Version:** 2.0-plan  
**Date:** 2026-12-05  
**Status:** DRAFT — Do not implement until approved  
**Based on:** CLEARSHIELD_TECHNICAL_AUDIT.md findings

---

## Executive Summary

ClearShield 1.x relies on regex-based source transforms that break on non-trivial C constructs, provide zero runtime protection, and are trivially defeatable at the binary level. Version 2.0 addresses every CRITICAL and HIGH audit finding through three architectural shifts:

1. Replace regex transforms with an AST-based engine (tree-sitter)
2. Add a hardened binary pipeline (UPX + IAT obfuscation + anti-tamper)
3. Establish a testing infrastructure that actually verifies semantic equivalence

Work is divided into six independently testable phases. Each phase delivers a shippable increment. No phase requires another phase to have started.

---

## Dependency Map

```
Phase 0 (tree-sitter foundation)
   └─► Phase 1 (CFG fix)         can start in parallel with Phase 2
   └─► Phase 3 (MBA/string AST)  depends on Phase 0

Phase 2 (binary hardening)        independent — no Phase 0 needed
Phase 4 (testing infra)           independent — works against 1.x and 2.x
Phase 5 (LLVM)                    independent — optional long-term track
```

---

## Phase 0 — AST Foundation

**Goal:** Replace the regex-based pipeline kernel with a tree-sitter parse/transform/reprint loop. All subsequent phases build transforms on top of this.

### Component 1 — AST-Based Source Transformation Engine

#### Architecture

```
Input C source
      │
      ▼
  tree-sitter parse()  →  CST (concrete syntax tree)
      │
      ▼
  TransformPipeline
    ├── CfgPass         (Phase 1)
    ├── MbaPass         (Phase 3)
    ├── StringPass      (Phase 3)
    └── ...
      │
      ▼
  SourceRebuilder      (node positions → edited text)
      │
      
      ▼
  Output C source
```

The key design decision: tree-sitter produces a **concrete** syntax tree with byte offsets for every node. We never rebuild the entire source from scratch; instead we accumulate a sorted list of `(start_byte, end_byte, replacement_text)` edits and apply them in reverse order. This preserves whitespace, comments, and preprocessor directives exactly as written.

#### Required dependencies

| Package | Version | Purpose |
|---------|---------|---------|
| `tree-sitter` | ^0.21.0 | Core parser infrastructure |
| `tree-sitter-c` | ^0.21.0 | C language grammar |

Install:
```
npm install tree-sitter tree-sitter-c
```

Both packages ship prebuilt binaries for Windows x64 via node-gyp. No MSYS2 or Clang required for the parsing layer.

#### Files to create

| File | Purpose |
|------|---------|
| `modules/ast/parser.js` | Singleton parser, `parse(src)` → CST |
| `modules/ast/editor.js` | `applyEdits(src, edits[])` — reverse-sorted replacement |
| `modules/ast/walk.js` | `walk(node, visitor)` — depth-first CST traversal helpers |
| `modules/ast/query.js` | `findAll(root, nodeType)`, `findFirst(root, nodeType)` |

#### Existing files to modify

None in Phase 0. The AST modules are additive; existing pipeline.js continues to call its current regex modules unchanged until Phase 1 and Phase 3 swap them out.

#### Implementation approach

**parser.js**
```js
'use strict';
const Parser = require('tree-sitter');
const C = require('tree-sitter-c');
let _parser = null;

function getParser() {
  if (!_parser) { _parser = new Parser(); _parser.setLanguage(C); }
  return _parser;
}

function parse(src) {
  return getParser().parse(src);
}

module.exports = { parse };
```

**editor.js**
```js
'use strict';
// edits: [ { startByte, endByte, text } ]  — may overlap if from different passes
function applyEdits(src, edits) {
  const buf = Buffer.from(src, 'utf8');
  // sort descending so later edits do not shift earlier offsets
  const sorted = [...edits].sort((a, b) => b.startByte - a.startByte);
  let result = buf;
  for (const { startByte, endByte, text } of sorted) {
    const before = result.slice(0, startByte);
    const after  = result.slice(endByte);
    result = Buffer.concat([before, Buffer.from(text, 'utf8'), after]);
  }
  return result.toString('utf8');
}
module.exports = { applyEdits };
```

**walk.js** — standard recursive visitor pattern; calls `visitor.enter(node)` and `visitor.leave(node)`. Handles named nodes only (tree-sitter anonymous nodes are punctuation).

**query.js** — thin wrappers over walk that collect all nodes of a given type or the first match.

#### Integration requirements

Phase 0 modules are pure utilities. No changes to pipeline.js, server.js, or any existing module. Run the existing test suite (Phase 4 will formalise this) against the unchanged pipeline after installing the new npm packages to confirm no regressions from the dependency addition.

#### Potential compatibility problems

- `tree-sitter` requires Node.js ≥ 16 and a C++ build toolchain (MSVC BuildTools or MinGW). MSYS2 is already installed for GCC; running `npm install` from an MSYS2 or standard Windows terminal will trigger `node-gyp rebuild` automatically.
- tree-sitter 0.21 changed the Node.js API compared to 0.20. Pin `tree-sitter` and `tree-sitter-c` to compatible minor versions and document them.
- The grammar parses standard C99/C11. GCC extensions (`__attribute__`, `__typeof__`, `__extension__`) may appear as `ERROR` nodes. Transforms must skip subtrees rooted at ERROR nodes to avoid corrupting them.

#### Performance impact

Parsing a 500-line C file takes ~0.5–2 ms on a modern CPU. This is negligible compared to GCC compile time (3–8 s). No caching is needed in Phase 0.

#### Testing methodology

```
npm install tree-sitter tree-sitter-c
node -e "const {parse}=require('./modules/ast/parser'); const t=parse('int f(){return 1;}'); console.log(t.rootNode.type);"
```
Expected: `translation_unit`

Corpus test: parse all 15 test fixtures from Phase 4's test suite. Assert zero `ERROR` nodes in any fixture.

#### Acceptance criteria

- `parse(src)` returns a CST with no thrown exceptions for all valid C99 inputs.
- `applyEdits(src, edits)` round-trips: `applyEdits(src, [])` === `src`.
- Zero regression on existing pipeline output (run with no tree-sitter passes enabled).
- No `ERROR` root nodes on the 15 canonical test fixtures.

---

## Phase 1 — CFG Flattening Fix

**Goal:** Rewrite `cfg_flatten.js` using the AST engine so that CFG applies to functions containing `break`, `continue`, nested switches, `do-while`, and non-int return types. Eliminate the state-variable split vulnerability.

### Component 3 — Redesigned CFG Flattening

#### Architecture

The current regex scanner is replaced with a proper control-flow model:

```
parse()  →  find all function_definition nodes
  for each function:
    extract_body()     → statement list from compound_statement
    build_cfg()        → CFG with explicit edges
    assign_states()    → map each block to a random u32 state ID
    lower_breaks()     → translate break/continue to state transitions
    emit_switch_loop() → produce the flattened switch(state) loop
    split_state_var()  → sv = sv_hi XOR sv_lo  (two u16 variables)
```

**Break/continue handling — the core design:**

Maintain a context stack during CFG construction:
```
contextStack = []
  entry type: { kind: 'loop'|'switch', breakState, continueState? }
```

When entering a `for`/`while`/`do-while`: push `{kind:'loop', breakState: S_AFTER_LOOP, continueState: S_LOOP_HEAD}`.  
When entering a `switch`: push `{kind:'switch', breakState: S_AFTER_SWITCH}`.  
On `break`: emit `sv_hi ^= sv_lo; sv_lo = breakState ^ sv_hi; continue;` targeting `contextStack.top().breakState`.  
On `continue`: emit transition to `contextStack.top().continueState`.  
On scope exit: pop context.

**State variable split (defeats single-variable deflat):**

Instead of `unsigned sv = STATE;` emit:
```c
volatile unsigned _sv_lo = 0x<rand16>U;
volatile unsigned _sv_hi = (_sv_lo ^ 0x<state ^ rand16>U);
```
Every read reconstructs the real state: `(_sv_lo ^ _sv_hi)`.  
Every write updates both halves consistently.  
An analyst or SMT solver now sees two variables whose individual values are meaningless.

#### Required dependencies

- Phase 0 AST engine (`modules/ast/parser.js`, `editor.js`, `walk.js`, `query.js`)

#### Files to create

| File | Purpose |
|------|---------|
| `modules/cfg2/block.js` | BasicBlock model — id, stmts[], successors[] |
| `modules/cfg2/builder.js` | Walks AST, emits blocks, handles break/continue via context stack |
| `modules/cfg2/emitter.js` | Converts blocks → flattened C source text |
| `modules/cfg2/index.js` | Drop-in replacement for `modules/cfg_flatten.js` public API |

#### Existing files to modify

| File | Change |
|------|--------|
| `modules/cfg_flatten.js` | Keep file; redirect export to `cfg2/index.js` **after** Phase 1 acceptance tests pass |
| `pipeline.js` | No change — still calls `cfgFlatten(body)` |

#### Implementation approach

**builder.js — context stack sketch:**
```js
class CfgBuilder {
  constructor(astBody) { this.contextStack = []; this.blocks = []; }

  visitCompound(node) {
    for (const child of node.namedChildren) this.visitStatement(child);
  }

  visitStatement(node) {
    switch (node.type) {
      case 'for_statement':
      case 'while_statement': {
        const afterBlock = this.newBlock();
        const headBlock  = this.newBlock();
        this.contextStack.push({ kind: 'loop',
          breakState: afterBlock.id, continueState: headBlock.id });
        this.visitBody(node);
        this.contextStack.pop();
        this.currentBlock.addSuccessor(headBlock);
        this.currentBlock = afterBlock;
        break;
      }
      case 'break_statement': {
        const ctx = this.topLoopOrSwitch();
        this.emit(`/* -> state ${ctx.breakState} */`);
        this.currentBlock.addSuccessor(ctx.breakState);
        this.currentBlock = this.newBlock(); // unreachable continuation
        break;
      }
      case 'continue_statement': {
        const ctx = this.topLoop();
        this.emit(`/* -> state ${ctx.continueState} */`);
        this.currentBlock.addSuccessor(ctx.continueState);
        this.currentBlock = this.newBlock();
        break;
      }
      // ... if, switch, return, expression_statement
    }
  }
}
```

**emitter.js — split state variable:**
```js
function emitPrologue(stateBits) {
  const rng16 = () => (Math.random() * 0xFFFF | 0) >>> 0;
  const lo    = rng16();
  const initHi = lo ^ stateBits;
  return [
    `volatile unsigned short _sv_lo = 0x${lo.toString(16).toUpperCase()}U;`,
    `volatile unsigned short _sv_hi = 0x${initHi.toString(16).toUpperCase()}U;`,
    `while (1) { switch (_sv_lo ^ _sv_hi) {`,
  ].join('\n');
}

function emitStateTransition(nextState) {
  const rng16 = () => (Math.random() * 0xFFFF | 0) >>> 0;
  const newLo = rng16();
  const newHi = newLo ^ nextState;
  return `_sv_lo = 0x${newLo.toString(16).toUpperCase()}U; ` +
         `_sv_hi = 0x${newHi.toString(16).toUpperCase()}U; continue;`;
}
```

#### Integration requirements

- Runs after opaque predicate injection (step 6 in pipeline) — unchanged from current ordering.
- emitter.js must call `indirectCalls` on function-call nodes inside case blocks if `opts.indirect` is true. Currently indirect calls run before CFG (step 10 in pipeline). After Phase 1, the ordering should be: CFG flattening → indirect calls (reverse the two steps). This requires a one-line change in pipeline.js.

#### Potential compatibility problems

- C code that uses `goto` will not be handled by the context stack model. The builder must detect `goto_statement` nodes and bail out of flattening that function (preserve the current skip behaviour for goto).
- GCC `__extension__` compound expressions may contain nested `break`/`continue`. The builder should not enter these as loop bodies.
- Very large functions (>500 statements) may produce a switch with 500+ cases. GCC -O0 handles this but compile time rises. Add a configurable `maxBlocks` limit (default: 200) that skips flattening functions exceeding it.

#### Performance impact

CFG construction: O(n) in statement count. For a 200-statement function: ~1 ms.  
Generated code size: ~3× expansion (each statement becomes a case block). Expected compile time increase: 2–5 s for large files.

#### Testing methodology

Differential test (see Phase 4):
1. Compile original → `orig.exe`, run with 10 input vectors, capture stdout.
2. Compile CFG-flattened → `flat.exe`, run same inputs, compare output.
3. Any stdout difference = FAIL.

Specific regression tests:
- Function with `for` loop containing `break` and `continue`
- Nested `for` with inner `break`
- `switch` with `break` in each case
- `do-while` loop
- Function returning `struct`
- Function with no control flow (single return)

#### Acceptance criteria

- 100% of functions in the 15-fixture corpus are flattened (current: ~40% due to break/continue guard).
- Zero `hasUnsafeJumps` bail-outs on the test corpus after the fix.
- All differential tests pass (same output pre/post obfuscation).
- Ghidra's "Aggressive Instruction Finder" recovers no recognisable loop structures in a flattened function's decompilation.
- State transition via `_sv_lo ^ _sv_hi` — Ghidra's decompiler does not simplify the state to a constant.

---

## Phase 2 — Hardened Binary Pipeline

**Goal:** After GCC produces a `.exe`, apply UPX packing, strip all symbols and debug info, obfuscate the Import Address Table, and inject a `.text` hash integrity check. This is the highest-priority work per the audit because all current protections are source-level only — a binary-level analyst bypasses them without reading the C.

### Component 6 — Hardened Binary Compilation Pipeline

#### Architecture

```
GCC compile  →  strip  →  UPX pack  →  IAT-obfuscated loader inject  →  final .exe
```

Each step is optional and gated by `opts.binary.*` flags. The whole pipeline runs inside `compiler.js:buildBinary()`.

#### Required dependencies

| Tool | Acquire | Purpose |
|------|---------|---------|
| UPX 4.x | `winget install upx` or download binary | PE packing, anti-static-analysis |
| `strip` (GNU binutils) | Already in MSYS2 MinGW64 (`C:\msys64\mingw64\bin\strip.exe`) | Remove symbol table and debug sections |

No new npm packages.

#### Files to create

| File | Purpose |
|------|---------|
| `modules/binary/strip.js` | Calls `strip.exe --strip-all` on the compiled PE |
| `modules/binary/upx.js` | Calls `upx --best` with timeout; verifies output size < input |
| `modules/binary/iat_stub.js` | Generates a C source stub that resolves Win32 APIs via `GetProcAddress` with FNV-1a hashed names |
| `modules/binary/integrity.js` | Generates a startup `.text` hash check injected into `main()` |

#### Existing files to modify

| File | Change |
|------|--------|
| `compiler.js` | `buildBinary()` calls the new binary pipeline steps after GCC |
| `server.js` | Pass `opts.binary` from request body to `buildBinary()` |
| `pipeline.js` | No change |

#### Implementation approach

**strip.js**
```js
const { execFile } = require('child_process');
const STRIP = 'C:\\msys64\\mingw64\\bin\\strip.exe';

function stripBinary(exePath) {
  return new Promise((resolve, reject) => {
    execFile(STRIP, ['--strip-all', exePath], { timeout: 15000 }, (err, _, stderr) => {
      if (err) reject(new Error(`strip failed: ${stderr}`));
      else resolve();
    });
  });
}
module.exports = { stripBinary };
```

**upx.js**
```js
function packUPX(exePath, opts = {}) {
  const level = opts.level || '--best';
  return new Promise((resolve) => {
    execFile(UPX, [level, '--force', exePath], { timeout: 60000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout, stderr });
    });
  });
}
```

**iat_stub.js — IAT obfuscation design:**

Instead of importing `printf`, `malloc`, etc. in the IAT, inject a header:
```c
#include <windows.h>
typedef int (*_printf_t)(const char *, ...);
static _printf_t _resolve_printf(void) {
  HMODULE h = GetModuleHandleA("msvcrt.dll");
  // FNV-1a hash of "printf" = 0xE40C292C
  char name[8] = {0x70,0x72,0x69,0x6e,0x74,0x66,0x00};  // stack string
  return (_printf_t)GetProcAddress(h, name);
}
#define printf (*_resolve_printf())
```

This removes `printf` from the IAT visible to `dumpbin /imports` or PE-bear.

Coverage: target the 10 most commonly used CRT functions (`printf`, `scanf`, `malloc`, `free`, `memcpy`, `memset`, `strlen`, `strcpy`, `fopen`, `fclose`). Each function gets its own resolver. The injection is prepended to the obfuscated C source **before** compilation, not after.

**integrity.js — .text hash check design:**

Inject at the top of `main()`:
```c
/* integrity check — patch detection */
{
  extern char __text_start[], __text_end[];
  unsigned long h = 2166136261UL;  /* FNV-1a offset basis */
  for (char *p = __text_start; p < __text_end; ++p)
    h = (h ^ (unsigned char)*p) * 16777619UL;
  if (h != 0x<expected_hash>UL) { ExitProcess(0xDEAD); }
}
```

The expected hash `0x<expected_hash>` is computed by a post-compile step: compile without the hash, compute FNV-1a over `.text`, recompile with the hash filled in. Two-pass compilation.

This defeats straightforward binary patches (NOP sleds over anti-debug checks, removed breakpoints, modified constants).

#### Integration requirements

The binary pipeline steps run sequentially inside `buildBinary()`:
1. Write `.c` to temp
2. GCC compile → `out.exe`
3. `stripBinary(out.exe)` — removes debuginfo before UPX sees it
4. `injectIAT(src)` — actually modifies the **source** before step 2 (must move IAT injection before GCC)
5. `integrityCheck(out.exe)` — two-pass: get hash → recompile with hash
6. `packUPX(out.exe)` — last step, wraps everything

Revised order: IAT source injection → GCC → strip → integrity inject (recompile) → UPX.

#### Potential compatibility problems

- UPX requires the PE to not be already packed. Guard with `upx -t` check before packing.
- Two-pass compile doubles build time (6–16 s total). Expose as opt-in flag `opts.binary.integrity = false` by default.
- IAT stubs reference `<windows.h>`. Code submitted without `#include <windows.h>` will compile successfully (we prepend it), but the stub resolvers add 1–3 KB of code.
- UPX is blocked by some AV engines. Document this in the UI: "UPX-packed binaries may trigger antivirus heuristics."
- `__text_start`/`__text_end` are not automatically defined in MinGW. Must add a linker script or use `GetModuleHandle(NULL)` + PE header parsing to find `.text` bounds at runtime.

**Preferred alternative for `.text` bounds:** parse the PE header in-process:
```c
static void* text_start(void) {
  HMODULE base = GetModuleHandleA(NULL);
  IMAGE_DOS_HEADER *dos = (IMAGE_DOS_HEADER*)base;
  IMAGE_NT_HEADERS *nt  = (IMAGE_NT_HEADERS*)((char*)base + dos->e_lfanew);
  IMAGE_SECTION_HEADER *sec = IMAGE_FIRST_SECTION(nt);
  for (int i = 0; i < nt->FileHeader.NumberOfSections; ++i, ++sec)
    if (memcmp(sec->Name, ".text", 5) == 0)
      return (char*)base + sec->VirtualAddress;
  return NULL;
}
```

#### Performance impact

| Step | Time |
|------|------|
| strip | ~200 ms |
| UPX (--best) | 2–8 s depending on binary size |
| Two-pass compile (integrity) | +3–8 s |
| Total added | 5–16 s |

Acceptable for a one-time build operation. Show progress in the UI ("Compiling… Hardening… Packing…") via a WebSocket or SSE stream.

#### Testing methodology

1. Build `test_protected.exe` with full hardening.
2. Verify it runs and produces correct output.
3. Open in PE-bear: assert `printf` is NOT in the IAT.
4. Open in x64dbg: attempt to attach → verify `IsDebuggerPresent` path is hit.
5. Patch one byte in the `.text` section with a hex editor → run → assert it exits without producing output.
6. `upx -t test_protected.exe` → assert "OK".

#### Acceptance criteria

- `printf` and 9 other CRT functions absent from IAT.
- UPX reports "OK" and binary runs correctly.
- One-byte patch to `.text` causes `ExitProcess` before `main()` logic.
- Ghidra auto-analysis takes >3× longer on packed binary than unpacked.

---

### Component 7 — Runtime Anti-Debug (sub-component of Phase 2)

The current `antidebug.js` module contains only compile-time pragmas. This component adds actual runtime detection.

#### Architecture

A C source fragment is prepended to every protected file when `opts.adbg === true`:

```c
/* ClearShield anti-debug stub — do not modify */
#ifdef _WIN32
#include <windows.h>
static void __attribute__((constructor, noinline)) _cs_adbg_init(void) {
  /* Method 1: IsDebuggerPresent */
  if (IsDebuggerPresent()) ExitProcess(0x1337);

  /* Method 2: PEB NtGlobalFlag — set to 0x70 by most debuggers */
  volatile unsigned char *peb = (unsigned char*)__readgsqword(0x60);
  if (peb[0xBC] & 0x70) ExitProcess(0x1337);

  /* Method 3: Heap flags — HEAP_TAIL_CHECKING_ENABLED set when debugged */
  HANDLE heap = GetProcessHeap();
  if (heap) {
    volatile unsigned *flags = (unsigned*)((char*)heap + 0x70);
    if (*flags & 0x40) ExitProcess(0x1337);
  }

  /* Method 4: RDTSC timing (debugger inserts delays) */
  unsigned lo1, hi1, lo2, hi2;
  __asm__ volatile ("rdtsc" : "=a"(lo1), "=d"(hi1));
  volatile unsigned sink = 0;
  for (int _i = 0; _i < 100; _i++) sink += _i;
  __asm__ volatile ("rdtsc" : "=a"(lo2), "=d"(hi2));
  unsigned long long t1 = ((unsigned long long)hi1 << 32) | lo1;
  unsigned long long t2 = ((unsigned long long)hi2 << 32) | lo2;
  if ((t2 - t1) > 10000000ULL) ExitProcess(0x1337);  /* >~3ms on modern CPU */
}
#endif
```

The `__attribute__((constructor))` causes GCC to call this before `main()`, making it invisible in a simple `main()` trace.

#### Files to modify

| File | Change |
|------|--------|
| `modules/antidebug.js` | Replace pragma-only output with the runtime stub above |

#### Potential compatibility problems

- `__readgsqword` is x86-64 only. Add `#ifdef __x86_64__` guard around PEB method.
- PEB offsets are Windows version specific. The 0x70/0xBC offsets are stable from XP to Windows 11 for x64.
- The RDTSC timing threshold (10,000,000 cycles ≈ 3 ms at 3 GHz) will false-positive on heavily loaded systems. Make the threshold configurable (`_CS_TIMING_THRESH` macro, default 10M).
- Some AV engines flag `IsDebuggerPresent` calls. The IAT stub module (iat_stub.js) should resolve `IsDebuggerPresent` via hash as well.

#### Acceptance criteria

- Attaching x64dbg to the protected binary causes immediate `ExitProcess` before the first user-defined instruction.
- The process exits normally (no `ExitProcess` triggered) when run outside a debugger.

---

## Phase 3 — AST-Based MBA and String Protection

**Goal:** Replace regex-based MBA and string transforms with AST-aware passes that handle all C expression types and all string literals.

### Component 4 — Improved MBA Transformations

#### Architecture

The current MBA covers only `var op var`, `num op var`, `var op num` via three regexes, misses `*`, `/`, `%`, `<<`, `>>`, and undercounts `opsCount`.

The new pass:
```
walk all binary_expression nodes in the AST
  for each node:
    determine operator type (from operator child node text)
    if operator in supported set:
      choose a degree-N identity
      emit replacement text
      record edit
```

Supported operators in v2.0:
- `+`, `-`, `|`, `^`, `&` — existing (expand coverage)
- `<<`, `>>` — new: bitwise shift identities
- Constant-only expressions — new: fold before encoding

#### MBA identity library — additional patterns

```
// Shift identities
x << n  ≡  (x * (1U << n))                       [XOR-encoded constant]
x >> n  ≡  (x / (1U << n))                       [add-noise encoded]

// Bit-rotation (new)
x  ≡  ((x << k) | (x >> (32-k))) rotated back    [for k = 1..7]

// Negation expansion
-x  ≡  (~x + 1)
~x  ≡  (-x - 1)

// Conditional zero (opaque-predicate style)
x + 0  →  (x | (y & ~y))                         [new degree-1]
x * 1  →  (x | (y ^ y))                          [new degree-1]
```

#### Files to create / modify

| File | Change |
|------|--------|
| `modules/mba2/identities.js` | Catalogue of MBA identities keyed by operator |
| `modules/mba2/pass.js` | AST walk, operator detection, substitution |
| `modules/mba2/index.js` | Drop-in replacement for `modules/mba.js` public API |
| `modules/mba.js` | Redirect to `mba2/index.js` after tests pass |

#### Potential compatibility problems

- The AST approach correctly identifies operator type, but it must handle both `binary_expression` and `assignment_expression` (e.g., `x += y`). The pass should expand `x += y` to `x = x + y` before applying MBA, then optionally re-compact.
- Signed integer overflow is undefined behaviour in C. MBA identities involving addition/subtraction must cast operands to `unsigned` to avoid UB.
- `opsCount` fix: increment on every substitution pass, not just the first degree. This requires passing the counter through the recursive `walk`.

#### Acceptance criteria

- MBA covers `<<` and `>>` operators.
- `opsCount` matches the number of `binary_expression` nodes actually modified.
- Zero compile errors introduced by any MBA substitution on the 15-fixture corpus.
- Differential tests pass: same output before and after MBA.

---

### Component 5 — Redesigned String and Constant Protection

#### Architecture

**Current weaknesses:**
- XOR skip for strings containing `%` leaves all format strings unprotected
- Rolling key at degree 2 is a fixed-length pattern trivially found by signature
- Constant encoding is not runtime-evaluated (optimizer folds it at -O2)

**v2.0 design — three-layer string protection:**

**Layer 1: Format-string proxy function**

Instead of skipping `%`-containing strings, replace them with a proxy:
```c
// Generated preamble
static int _cs_printf(const char *fmt_enc, size_t len, ...) {
  char *fmt = _cs_decode(fmt_enc, len);
  va_list ap; va_start(ap, len);
  int r = vprintf(fmt, ap);
  va_end(ap);
  free(fmt);
  return r;
}
```
Now `printf("value: %d\n", x)` becomes `_cs_printf(<encrypted>, <len>, x)`.

**Layer 2: Per-string unique key derived from function address**
```c
static char * _cs_decode_<id>(void) {
  // key derived from address of nearest function — changes if binary is rebased
  unsigned key = (unsigned)(uintptr_t)_cs_decode_<id>;
  key ^= 0x<compile_time_xor>;
  static unsigned char enc[] = { ... };
  char *out = malloc(<len>+1);
  for (int i = 0; i < <len>; ++i)
    out[i] = enc[i] ^ (unsigned char)(key >> ((i & 3) * 8));
  out[<len>] = 0;
  return out;  // caller frees
}
```
The function-address component makes the key different for each string's hosting function and means static analysis cannot recover the key without knowing the binary's load address.

**Layer 3: Runtime constant encoding**

Replace compile-time constant folding with a function call:
```c
// Instead of: int x = (0xABU ^ 0xFFU);  ← optimizer folds this
// Generate:
static volatile unsigned _cs_c0 = 0xABU;
static volatile unsigned _cs_k0 = 0xFFU;
// Usage:
int x = (int)(_cs_c0 ^ _cs_k0);
```
`volatile` prevents the optimizer from folding either variable.

#### Files to create

| File | Purpose |
|------|---------|
| `modules/strenc2/scanner.js` | AST walk to find all `string_literal` nodes |
| `modules/strenc2/encoder.js` | Per-string key derivation, encoder, decoder stub generator |
| `modules/strenc2/preamble.js` | Generates `_cs_printf`, `_cs_decode_*` functions |
| `modules/strenc2/index.js` | Drop-in for `modules/xor_strings.js` and `modules/stack_strings.js` |

#### Potential compatibility problems

- `_cs_decode_<id>` returns `malloc`-allocated memory. Any protected string used as a `const char *` argument that the callee stores (not just reads) will have a dangling pointer after free. This is a correctness risk. Guard: only protect string literals that appear as direct arguments to function calls, not those used as initializers for `static` or `global` variables.
- Wide strings (`L"..."`) and `u8`-prefixed strings must be excluded.
- The format-string proxy requires `<stdarg.h>` and `<stdlib.h>`. Prepend these includes.

#### Acceptance criteria

- 100% of string literals (including format strings) in the test corpus are encrypted.
- Strings are not visible in a `strings.exe` scan of the compiled binary.
- Differential tests pass for all 15 fixtures including those using `printf`/`fprintf`.
- `volatile` constants are not folded by GCC -O2 (verify with `-fdump-tree-optimized`).

---

## Phase 4 — Testing Infrastructure

**Goal:** Build a test harness that proves semantic equivalence between original and protected code, and benchmarks RE difficulty.

### Component 8 — Automated Functional Equivalence Testing

#### Architecture

```
test_runner.js
  for each fixture in fixtures/:
    1. compile original    → orig.exe
    2. obfuscate           → protected.c
    3. compile protected   → protected.exe
    4. for each input_vec:
         run orig.exe      → stdout_orig
         run protected.exe → stdout_prot
         assert stdout_orig === stdout_prot
    5. if any assert fails → FAIL + diff
```

#### Required dependencies

| Package | Purpose |
|---------|---------|
| Node.js built-in `child_process.execFile` | Run executables |
| Node.js built-in `assert` | Comparison |

No new npm packages needed.

#### Files to create

| File | Purpose |
|------|---------|
| `test/fixtures/` | 15 canonical C source files (see below) |
| `test/vectors/` | JSON files mapping fixture name → input vectors |
| `test/run.js` | Test runner: compile, obfuscate, execute, compare |
| `test/report.js` | Formats pass/fail table per fixture × technique |

#### Fixture corpus — 15 files

| # | Name | Tests |
|---|------|-------|
| 1 | `hello.c` | Minimal printf, string encryption |
| 2 | `arithmetic.c` | +, -, *, /, %, <<, >> — MBA coverage |
| 3 | `for_break.c` | for loop with break, continue |
| 4 | `nested_loops.c` | Nested for with inner break |
| 5 | `switch_full.c` | switch with fallthrough and break |
| 6 | `do_while.c` | do-while with continue |
| 7 | `strings_mixed.c` | printf formats + non-format strings |
| 8 | `structs.c` | struct return values |
| 9 | `recursion.c` | Recursive function |
| 10 | `static_local.c` | static local variables |
| 11 | `pointers.c` | Pointer arithmetic, arrays |
| 12 | `bitops.c` | All bitwise operators |
| 13 | `multifunction.c` | 5 functions, mixed control flow |
| 14 | `constants.c` | Integer constants 0–0xFFFFFFFF |
| 15 | `edge_cases.c` | goto (must NOT be flattened), empty functions, single-return |

#### Input vectors

Each fixture has a JSON file: `{ "args": [["1","2"], ["0","0"], ["-1","100"]] }`. The test runner passes each args array as argv to the executable and captures stdout + stderr + exit code. All three must match.

#### Implementation approach

```js
// test/run.js sketch
async function runFixture(fixturePath, opts) {
  const src   = fs.readFileSync(fixturePath, 'utf8');
  const origExe  = await compile(src, 'orig');
  const obfResult = run(src, opts, 3);
  if (!obfResult) return { status: 'OBF_FAIL' };
  const obfExe   = await compile(obfResult.code, 'obf');
  if (!obfExe.ok) return { status: 'COMPILE_FAIL', errors: obfExe.errors };

  const vectors = loadVectors(fixturePath);
  for (const args of vectors.args) {
    const origOut = await exec(origExe.path, args);
    const obfOut  = await exec(obfExe.path,  args);
    if (origOut.stdout !== obfOut.stdout || origOut.exitCode !== obfOut.exitCode)
      return { status: 'SEMANTIC_FAIL', args, origOut, obfOut };
  }
  return { status: 'PASS' };
}
```

#### Acceptance criteria

- All 15 fixtures PASS with default options (level 3, all techniques on).
- Each individual technique can be isolated and tested (run with only one technique on, all others off).
- Test suite completes in < 3 minutes (15 fixtures × ~10 s each).
- CI-ready: `node test/run.js` exits 0 on all pass, 1 on any failure.

---

### Component 9 — RE Benchmark Suite

#### Architecture

Measure the analyst time and tool effort required to reverse a protected binary vs. the original. Use Ghidra (open source, scriptable) as the primary RE tool.

#### Files to create

| File | Purpose |
|------|---------|
| `bench/ghidra_script/AutoAnalyze.java` | Ghidra headless script: run full analysis, count recovered function names, function count, cross-reference count |
| `bench/run_bench.js` | Builds orig.exe and protected.exe, runs Ghidra headless on both, diffs the reports |
| `bench/fixtures/` | 3 representative programs: `bench_simple.c`, `bench_medium.c`, `bench_complex.c` |

#### Metrics collected

| Metric | Lower is harder to reverse |
|--------|---------------------------|
| Recovered function names | fewer = better |
| Identified string literals | fewer = better |
| Ghidra analysis time | longer = better |
| Cross-reference count | fewer = better (fewer meaningful xrefs) |
| Decompiled function similarity to original (manual score 0–10) | lower = better |

#### Ghidra headless invocation

```js
execFile('analyzeHeadless', [
  projectDir, 'BenchProject',
  '-import', exePath,
  '-postScript', 'AutoAnalyze.java',
  '-scriptlog', outputLog,
  '-deleteProject',
], { timeout: 300000 });
```

Requires Ghidra installed and `analyzeHeadless` on PATH or hardcoded path.

#### Acceptance criteria

- Recovered string count decreases by ≥90% after obfuscation.
- Ghidra analysis time increases by ≥2× on the complex benchmark.
- Recovered function name count (non-junk) decreases by ≥50%.
- Benchmark runs reproducibly (same results on two consecutive runs of same binary).

---

## Phase 5 — Compiler Compatibility

### Component 10 — Compiler Compatibility and Regression Testing

#### Architecture

All GCC-extension constructs currently emitted by ClearShield must be guarded so the protected source compiles on GCC 9+, Clang 10+, and MSVC 2019+.

#### Current GCC-specific constructs that need guards

| Construct | Module | Fix |
|-----------|--------|-----|
| `__typeof__(&func)` | indirect.js | `#ifdef __GNUC__` guard; fallback: `void*` cast |
| `__attribute__((used, noinline))` | junk.js | `#ifdef __GNUC__`; remove for MSVC |
| `__attribute__((constructor))` | antidebug.js (v2.0) | `#ifdef __GNUC__`; use `DllMain` or `__declspec(allocate(".CRT$XCU"))` for MSVC |
| `__asm__ volatile ("rdtsc" ...)` | antidebug.js (v2.0) | `#ifdef __GNUC__`; use `__rdtsc()` intrinsic for MSVC |
| `__extension__({...})` | stack_strings.js | `#ifdef __GNUC__`; fallback: individual assignments |
| `__readgsqword(0x60)` | antidebug.js (v2.0) | Clang supports this; MSVC: `__readgsqword` intrinsic (same name, different header) |

#### Compatibility matrix target

| Feature | GCC 9+ | Clang 10+ | MSVC 2019+ |
|---------|--------|-----------|------------|
| CFG flattening | ✓ | ✓ | ✓ |
| MBA | ✓ | ✓ | ✓ |
| String encryption | ✓ | ✓ | ✓ |
| Anti-debug (IsDebuggerPresent) | ✓ | ✓ | ✓ |
| Anti-debug (RDTSC) | ✓ | ✓ | ✓ (via `__rdtsc()`) |
| Anti-debug (constructor) | ✓ | ✓ | Partial (`.CRT$XCU`) |
| Junk functions | ✓ | ✓ | Partial (no `__attribute__`) |
| Indirect calls | ✓ | ✓ | ✓ (with void* fallback) |

#### Files to modify

| File | Change |
|------|--------|
| All `modules/*.js` | Wrap GCC extensions in `#ifdef __GNUC__` / `#ifdef _MSC_VER` as listed above |
| `compiler.js` | Add `CLANG_PATH` detection; support passing `compiler: 'clang'` option |
| `server.js` | Accept optional `compiler` field in request body |

#### Testing methodology

Build each of the 15 fixtures with:
```
gcc   -std=c11 -O0 fixture_protected.c -o out_gcc.exe
clang -std=c11 -O0 fixture_protected.c -o out_clang.exe
cl    /std:c11      fixture_protected.c /Fe:out_msvc.exe   (if MSVC available)
```
Assert all three compile with zero errors. Run differential tests against GCC-compiled reference binary.

#### Acceptance criteria

- All 15 fixtures compile with GCC 9+, Clang 12+ with zero errors.
- MSVC 2019 compiles 12/15 fixtures with zero errors (3 fixtures may require `adbg: false` for MSVC compatibility — document which).
- Zero semantic differences between GCC-compiled and Clang-compiled outputs on all 15 fixtures.

---

## Phase 5 (Parallel Track) — LLVM Integration

**Status:** Optional. Does not block Phases 0–4. Pursue after Phase 2 is stable.

### Component 2 — LLVM Integration

#### Architecture

```
input C source
      │
      ▼
  clang -emit-llvm -c -o out.bc     (compile to LLVM bitcode)
      │
      ▼
  opt -load-pass-plugin cs_passes.so  (apply custom LLVM passes)
   ├── CSCFGFlattener     (IR-level, handles ALL C constructs)
   ├── CSMBASplitter      (instruction-level, covers all IntBinOp)
   └── CSBogusFlow        (BB-level)
      │
      ▼
  clang out_obf.bc -o protected.exe  (emit native binary)
```

LLVM passes operate on LLVM IR, which is fully typed and already past the C preprocessor. This eliminates every "skip this construct" limitation in the source-level transforms.

#### Required dependencies

| Tool | Acquire |
|------|---------|
| LLVM/Clang 17+ | `winget install LLVM.LLVM` |
| CMake 3.20+ | For building the passes plugin |
| MSVC or MinGW | For C++ compilation of the pass plugin |

#### Files to create

| File | Purpose |
|------|---------|
| `llvm_passes/CMakeLists.txt` | Build config for the LLVM pass plugin |
| `llvm_passes/CSCFGFlattener.cpp` | IR-level CFG flattening (port of modules/cfg2/) |
| `llvm_passes/CSMBASplitter.cpp` | IR-level MBA on BinaryOperator instructions |
| `llvm_passes/CSBogusFlow.cpp` | IR-level bogus control flow |
| `llvm_passes/plugin_main.cpp` | `PassPluginLibraryInfo` registration |
| `modules/llvm_pipeline.js` | Node.js: spawn clang + opt + clang pipeline |

#### Implementation notes

This is the most significant engineering undertaking in ClearShield 2.0. Estimated effort: 4–6 weeks for a developer familiar with LLVM's pass infrastructure. Key references:
- LLVM Writing an LLVM Pass (new pass manager, LLVM 14+)
- Obfuscator-LLVM source (GitHub: obfuscator-llvm/obfuscator) as a reference implementation
- Hikari (GitHub: HikariObfuscator/Hikari) as a more complete reference

LLVM passes work at the IR level and are unaffected by C syntax — `break`, `continue`, `goto`, nested loops, complex expressions, all handled uniformly because they are already lowered to basic blocks and phi nodes.

#### Potential compatibility problems

- LLVM pass API changed significantly between LLVM 13 and LLVM 17 (new pass manager). Pin to LLVM 17+ and use the new PM API throughout.
- Building the plugin requires the LLVM development headers. On Windows: install LLVM via `winget` and add `llvm-config` to PATH.
- Node.js spawning of `opt` on Windows requires the full path and `.exe` extension.
- The existing pipeline.js source-level passes and the LLVM IR passes should not both run on the same code (double obfuscation will produce unmaintainable output). Use `opts.engine: 'source'` (default) or `opts.engine: 'llvm'`.

#### Acceptance criteria

- LLVM pipeline compiles and obfuscates `multifunction.c` (fixture 13) with zero errors.
- LLVM-obfuscated binary passes all differential tests.
- CFG flattening via LLVM handles 100% of functions (no break/continue exceptions).
- LLVM pipeline produces binaries ≤10% larger than source-pipeline binaries for the same input.

---

## Development Phases — Summary

### Phase 0: AST Foundation
**Effort:** 2–3 days  
**Risk:** Low  
**Deliverable:** tree-sitter parser wrapper, editor, walk/query utilities  
**Test:** Parse 15 fixtures, zero ERROR nodes  

### Phase 1: CFG Fix (depends on Phase 0)
**Effort:** 1–2 weeks  
**Risk:** Medium (CFG is the most complex transform)  
**Deliverable:** Break/continue-aware CFG, split state variable  
**Test:** 100% fixture flattening rate, all differential tests pass  

### Phase 2: Binary Hardening (independent)
**Effort:** 1–2 weeks  
**Risk:** Medium (two-pass compile, UPX integration)  
**Deliverable:** Strip + UPX + IAT obfuscation + runtime anti-debug  
**Test:** IAT clean, debugger attach triggers exit, .text patch triggers exit  

### Phase 3: AST MBA + Strings (depends on Phase 0)
**Effort:** 1 week  
**Risk:** Low (additive, well-understood transforms)  
**Deliverable:** Full-operator MBA, format-string encryption, volatile constants  
**Test:** 100% string encryption, MBA covers << >> operators  

### Phase 4: Testing Infrastructure (independent)
**Effort:** 3–5 days  
**Risk:** Low  
**Deliverable:** 15-fixture differential test suite, Ghidra RE benchmark  
**Test:** All 15 fixtures pass; benchmark reproducible  

### Phase 5: LLVM (independent, optional)
**Effort:** 4–6 weeks  
**Risk:** High (LLVM pass development is complex)  
**Deliverable:** LLVM plugin with CFG/MBA/bogus flow passes  
**Test:** All differential tests pass via LLVM pipeline  

---

## Files That Must NOT Be Modified

The following files are off-limits during ClearShield 2.0 development until the new module for each is accepted:

| File | Replaced by | Phase |
|------|-------------|-------|
| `modules/cfg_flatten.js` | `modules/cfg2/index.js` | Phase 1 |
| `modules/mba.js` | `modules/mba2/index.js` | Phase 3 |
| `modules/xor_strings.js` | `modules/strenc2/index.js` | Phase 3 |
| `modules/stack_strings.js` | `modules/strenc2/index.js` | Phase 3 |
| `modules/antidebug.js` | Modified in-place | Phase 2 |
| `modules/const_encode.js` | Modified in-place | Phase 3 |

All other files (`server.js`, `compiler.js`, `pipeline.js`, `public/`) are shared and may be modified across phases.

---

## Approval Gate

This plan is a design document only. No implementation work begins until this document is reviewed and the following sign-off is recorded:

- [ ] All 10 component architectures reviewed and approved
- [ ] Phase ordering confirmed
- [ ] "Files not to modify" list confirmed
- [ ] LLVM track (Phase 5) confirmed as optional / deferred
- [ ] Testing acceptance criteria confirmed

**Approved by:** _______________  
**Date:** _______________
