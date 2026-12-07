'use strict';
// ── SYMBOL RENAMING ──────────────────────────────────────────────────────────
// Renames user-defined identifiers to random hex strings.
//
// Rules (applied in order):
//   1. Skip lines that start with '#' (preprocessor directives)
//   2. Copy string literals ("...") and char literals ('...') verbatim —
//      never rename inside them
//   3. Skip identifiers starting with __ (compiler builtins: __attribute__,
//      __extension__, __GNUC__, __asm__, etc.)
//   4. Skip C/stdlib/Windows reserved words
//   5. Skip ALL_CAPS (macros/constants)
//   6. Skip already-obfuscated names (_[hex8])
//   7. Everything else → consistent random hex name
// ────────────────────────────────────────────────────────────────────────────

const { rs, rng, sha256Name } = require('./utils');

const RESERVED = new Set([
  // ── C89/C90 keywords ───────────────────────────────────────────────────────
  'auto','break','case','char','const','continue','default','do','double',
  'else','enum','extern','float','for','goto','if','inline','int','long',
  'register','return','short','signed','sizeof','static','struct','switch',
  'typedef','union','unsigned','void','volatile','while',
  // ── C99 keywords ───────────────────────────────────────────────────────────
  'restrict',
  // ── C11 keywords (single-underscore, not caught by __ rule) ───────────────
  '_Bool','_Complex','_Imaginary','_Noreturn','_Alignas','_Alignof',
  '_Static_assert','_Thread_local','_Generic','_Atomic',
  // ── Common identifiers ─────────────────────────────────────────────────────
  'main','NULL','EOF','TRUE','FALSE',
  // ── stdbool.h (C99) ────────────────────────────────────────────────────────
  'bool','true','false',
  // ── stdio.h ────────────────────────────────────────────────────────────────
  'printf','scanf','sscanf','malloc','calloc','realloc','free',
  'strlen','strcpy','strncpy','strcat','strncat','strcmp','strncmp',
  'strchr','strrchr','strstr','strtok','strdup','strndup',
  'sprintf','snprintf','fprintf','fscanf','vprintf','vfprintf','vsprintf','vsnprintf',
  'fopen','fclose','fread','fwrite','feof','ferror','clearerr',
  'fseek','ftell','fgetpos','fsetpos','rewind','fflush',
  'fgets','fputs','fgetc','fputc','puts','gets','getchar','putchar','ungetc',
  'perror','remove','rename','tmpfile','tmpnam',
  'exit','abort','atexit','_Exit',
  'atoi','atof','atol','atoll',
  'strtol','strtoul','strtoll','strtoull','strtod','strtof','strtold',
  // ── stdlib.h / string.h helpers ────────────────────────────────────────────
  'memcpy','memmove','memset','memcmp','memchr',
  'abs','labs','llabs','div','ldiv','lldiv',
  'rand','srand','system','getenv','bsearch','qsort',
  // ── math.h ─────────────────────────────────────────────────────────────────
  'fabs','sqrt','pow','exp','exp2','log','log2','log10','log1p','expm1',
  'ceil','floor','round','trunc','fmod','remainder','fma',
  'sin','cos','tan','asin','acos','atan','atan2',
  'sinh','cosh','tanh','asinh','acosh','atanh',
  'hypot','cbrt','ldexp','frexp','modf','scalbn','ilogb','logb',
  'fmin','fmax','fdim','nan','isnan','isinf','isfinite','isnormal',
  // ── time.h / assert.h / stdarg.h / stddef.h ────────────────────────────────
  'time','clock','difftime','mktime','gmtime','localtime','strftime','asctime','ctime',
  'assert','offsetof',
  'va_list','va_start','va_end','va_arg','va_copy',
  // ── Types: stddef.h / sys/types.h ──────────────────────────────────────────
  'FILE','size_t','ssize_t','ptrdiff_t','off_t','wchar_t','wint_t',
  'clock_t','time_t','div_t','ldiv_t',
  // ── stdint.h fixed-width types (all lowercase — not caught by ALL_CAPS) ────
  'int8_t','int16_t','int32_t','int64_t',
  'uint8_t','uint16_t','uint32_t','uint64_t',
  'int_least8_t','int_least16_t','int_least32_t','int_least64_t',
  'uint_least8_t','uint_least16_t','uint_least32_t','uint_least64_t',
  'int_fast8_t','int_fast16_t','int_fast32_t','int_fast64_t',
  'uint_fast8_t','uint_fast16_t','uint_fast32_t','uint_fast64_t',
  'intptr_t','uintptr_t','intmax_t','uintmax_t',
  // ── ctype.h ────────────────────────────────────────────────────────────────
  'isdigit','isxdigit','isalpha','isalnum','isupper','islower',
  'isspace','ispunct','isprint','isgraph','iscntrl','isblank',
  'toupper','tolower',
  // ── POSIX unistd.h / fcntl.h ───────────────────────────────────────────────
  'read','write','open','close','lseek','stat','fstat','lstat',
  'mkdir','rmdir','unlink','rename','getcwd','chdir','getpid','getppid',
  'access','dup','dup2','pipe','fork','execv','execvp','waitpid',
  // ── Windows API types ──────────────────────────────────────────────────────
  'DWORD','BOOL','BYTE','WORD','LONG','ULONG','HANDLE','HWND','HDC',
  'HINSTANCE','HMODULE','LPSTR','LPCSTR','LPWSTR','LPCWSTR','WPARAM',
  'LPARAM','LRESULT','VOID','PVOID','LPVOID','WINAPI','CALLBACK','APIENTRY',
  // ── Windows API functions ──────────────────────────────────────────────────
  'GetTickCount64','GetLocalTime','GetComputerNameA','GetUserNameA',
  'GlobalMemoryStatusEx','GetDiskFreeSpaceExA','EnumProcesses',
  'CreateThread','WaitForSingleObject','CloseHandle',
  // ── Preprocessor directive words ───────────────────────────────────────────
  'include','define','undef','ifdef','ifndef','endif','elif',
  'pragma','error','warning','line',
  // ── Standard streams / fd constants ────────────────────────────────────────
  'stderr','stdout','stdin','STDIN_FILENO','STDOUT_FILENO','STDERR_FILENO',
  // ── GCC attribute names (appear inside __attribute__((...))) ───────────────
  'used','noinline','noreturn','unused','packed','aligned','section',
  'visibility','deprecated','optimize','constructor','destructor',
  'pure','const','weak','alias','format','fallthrough',
]);

function shouldSkip(id) {
  if (RESERVED.has(id))                     return true;  // reserved word
  if (id.startsWith('__'))                  return true;  // compiler builtin (__attribute__, __extension__, etc.)
  if (/^[A-Z_][A-Z0-9_]*$/.test(id))       return true;  // ALL_CAPS macro (incl. single-char)
  if (/^_[0-9a-fOl]{8}$/.test(id))         return true;  // already obfuscated (hex or lookalike)
  return false;
}

function renameLine(line, map, counter, salt, reverseMap) {
  let result = '';
  let i = 0;
  const n = line.length;

  while (i < n) {
    const c = line[i];

    // ── String literal — copy verbatim ───────────────────────────────────
    if (c === '"') {
      result += c; i++;
      while (i < n) {
        if (line[i] === '\\' && i + 1 < n) { result += line[i] + line[i + 1]; i += 2; continue; }
        result += line[i];
        if (line[i++] === '"') break;
      }
      continue;
    }

    // ── Char literal — copy verbatim ──────────────────────────────────────
    if (c === "'") {
      result += c; i++;
      while (i < n) {
        if (line[i] === '\\' && i + 1 < n) { result += line[i] + line[i + 1]; i += 2; continue; }
        result += line[i];
        if (line[i++] === "'") break;
      }
      continue;
    }

    // ── Identifier ────────────────────────────────────────────────────────
    if (/[a-zA-Z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_]/.test(line[j])) j++;
      const id = line.slice(i, j);

      // If a letter immediately follows a digit it's a numeric literal suffix
      // or hex digits (0xDEAD, 123UL, 1.5f) — never rename these
      if (i > 0 && /[0-9]/.test(line[i - 1])) {
        result += id;
        i = j;
        continue;
      }

      if (shouldSkip(id)) {
        result += id;
      } else {
        if (!map.has(id)) { allocName(salt, id, map, reverseMap); counter.n++; }
        result += map.get(id);
      }
      i = j;
      continue;
    }

    result += c;
    i++;
  }
  return result;
}

// Allocate a SHA-256-based name for `id` using `salt`, with collision detection.
// If two identifiers produce the same 8-char hash prefix (p ≈ 1.2e-6 per pair),
// we perturb the input and retry. After 10 retries, fall back to PRNG.
function allocName(salt, id, map, reverseMap) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = sha256Name(salt, attempt === 0 ? id : id + '\x01' + attempt);
    if (!reverseMap.has(candidate)) {
      map.set(id, candidate);
      reverseMap.set(candidate, id);
      return candidate;
    }
  }
  // Extremely unlikely 10-collision; fall back to PRNG (non-reproducible even
  // for seeded builds, but correct — the rename map still stays consistent).
  const fallback = rs();
  map.set(id, fallback);
  reverseMap.set(fallback, id);
  return fallback;
}

// seed: build seed (string or number) for deterministic SHA-256 names.
//       Pass null/undefined for non-seeded builds; a random salt is used.
function renameSymbols(src, seed) {
  // For non-seeded builds, generate a random 32-bit salt once per pass.
  // This keeps names unpredictable even without a fixed seed, while still
  // being consistent within the same renameSymbols() call.
  const salt = (seed !== null && seed !== undefined) ? String(seed) : String(rng() >>> 0);

  const map        = new Map();
  const reverseMap = new Map();   // obfName → original id, for collision detection
  const counter    = { n: 0 };

  const processed = src.split('\n').map(line => {
    // Don't touch preprocessor lines (#include, #define, etc.)
    if (line.trim().startsWith('#')) return line;
    return renameLine(line, map, counter, salt, reverseMap);
  });

  return { src: processed.join('\n'), map, count: counter.n };
}

module.exports = { renameSymbols, RESERVED };
