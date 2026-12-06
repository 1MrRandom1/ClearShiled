# ClearShield

> C source-code obfuscation engine — CFG flattening, MBA rewrites, opaque predicates, bogus control flow, and more.

ClearShield transforms semantically correct C source into an equivalent but analysis-resistant form. It is a **Node.js** engine backed by **tree-sitter** for AST-accurate transformations — no regex hacks. Output compiles cleanly under GCC (`-std=c11 -O0`) and produces bit-identical stdout/exit codes to the original.

---

## Features

| Pass | Technique | Notes |
|------|-----------|-------|
| Strip & parse | Comment removal, `@cs:` policy annotations | Preserves semantics |
| Anti-debug | ptrace / timing header injection | Inserted before all user code |
| Junk functions | Dead-code function generation | Polymorphic, never called |
| String encryption | XOR / multi-layer (degree 1–3) | strenc2 engine |
| Stack strings | Char-by-char runtime assembly | Fallback / complement to XOR |
| Variable splitting | `int x` → `int x_lo, x_hi` | Runs before CFG to maximise splits |
| Opaque predicates | Always-true / always-false guards | 9 single-var + 3 two-var predicates |
| CFG flattening | Strategies A / B / C / **D** (triple-XOR split) | Block splitting, cyclomatic inflation |
| Bogus control flow | Dead else-branch with perturbed constants | Looks identical to real code |
| Indirect calls | Function-pointer dispatch table | Defeats call-graph recovery |
| MBA rewrites | 4-pass registry-based multi-variant | 7 operators, 70+ identities |
| Constant encoding | 4 strategies: split, neg+offset, 3-XOR, arith chain | Per-constant random strategy |
| Symbol renaming | All locals / params → random identifiers | Last pass, applied globally |

---

## Architecture

```
pipeline.js          ← orchestrates the 13-step transform chain
server.js            ← Express HTTP API + multipart upload
modules/
  cfg2/              ← CFG flattening (index, emitter_multi, splitter)
  mba2/              ← MBA engine (identities, registry, index)
  strenc2/           ← XOR string encryption
  opaque.js          ← opaque predicate library
  bogus_cf.js        ← bogus control-flow injection
  const_encode.js    ← 4-strategy constant encoding
  var_split.js       ← variable splitting
  rename.js          ← symbol renaming
  junk.js            ← junk function generator
  antidebug.js       ← anti-debug header
  indirect.js        ← indirect call dispatch
  stack_strings.js   ← stack-string assembly
  policy.js          ← per-function protection profiles
  utils.js           ← seeded PRNG, helpers
public/              ← web UI (index.html, app.js, style.css)
test/
  fixtures/          ← 28 C source test programs
  vectors/           ← expected output snapshots
```

---

## Quick Start

**Requirements:** Node.js ≥ 18, GCC (MinGW-w64 on Windows or system GCC on Linux/macOS)

```bash
git clone https://github.com/1MrRandom1/ClearShiled.git
cd ClearShiled
npm install
node server.js          # starts on http://localhost:3000
```

Open `http://localhost:3000` in a browser, paste or upload a `.c` file, pick a protection level and strategy, then hit **Obfuscate**.

### CLI / programmatic use

```js
const { run } = require('./pipeline');
const fs = require('fs');

const src = fs.readFileSync('example.c', 'utf8');
const { code, meta } = run(src, { seed: 42 }, /* level 1-3 */ 2);

fs.writeFileSync('example_obf.c', code);
console.log(meta.cfgMetrics);   // per-function CFG stats
```

`run(src, opts, level)` returns `{ code, meta }`. `opts.seed` makes the output reproducible.

---

## Protection Levels

| Level | Passes enabled |
|-------|---------------|
| 1 — Light | String enc, stack strings, junk fns, rename |
| 2 — Medium | + opaque predicates, CFG flatten, bogus CF, indirect calls |
| 3 — Heavy | + MBA (4 passes), constant encoding, var split, anti-debug, whitespace compact |

---

## Per-function Policies

Annotate any function with `// @cs:<policy>` on the line before its definition:

```c
// @cs:off
void debug_print(const char *s) { puts(s); }   // untouched

// @cs:critical
int auth_check(int token) { ... }               // max protection
```

Policies: `off` · `light` · `medium` · `strong` · `critical`

---

## Running Tests

```bash
node test/run.js
# 28 fixtures × N random seeds — compiles and diffs stdout/exit code
```

GCC path is auto-detected. Set `GCC` env var to override:

```bash
GCC=C:\msys64\mingw64\bin\gcc.exe node test/run.js
```

---

## CFG Strategies

| Strategy | Description |
|----------|-------------|
| A | Single dispatcher with random block ordering |
| B | Switch–case chains with junk cases |
| C | Nested if-chains with opaque keys |
| **D** | Triple-XOR block splitting (default in 2.2) |

Strategy D splits each basic block into up to 3 sub-blocks joined by XOR-derived dispatch variables, maximising cyclomatic complexity inflation.

---

## Versioning

| Version | Key additions |
|---------|---------------|
| 2.0 | Core pipeline: CFG A/B/C, MBA, string enc, rename |
| 2.1 | Multi-strategy CFG, seeded PRNG, expanded protections |
| 2.2 | Strategy D, block splitting, MBA registry (70+ identities), policy annotations, 4-strategy const encoding, improved opaque predicates |

---

## License

MIT — see [LICENSE](LICENSE).
