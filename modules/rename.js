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

const { rs, rh, rng } = require('./utils');

// Lookalike name: same _[8-char] structure as rs() but with 0→O and 1→l
// substitutions so the identifier is not pure [0-9a-f] and cannot be
// bulk-matched or stripped by a single regex.
function rn() {
  if (rng() % 2 === 0) {
    return '_' + rh(8).replace(/0/g, 'O').replace(/1/g, 'l');
  }
  return rs();
}

const RESERVED = new Set([
  // C keywords
  'auto','break','case','char','const','continue','default','do','double',
  'else','enum','extern','float','for','goto','if','inline','int','long',
  'register','return','short','signed','sizeof','static','struct','switch',
  'typedef','union','unsigned','void','volatile','while',
  // Common identifiers
  'main','NULL','EOF','TRUE','FALSE',
  // stdio / stdlib
  'printf','scanf','malloc','calloc','realloc','free','strlen','strcpy',
  'strncpy','strcat','strncat','strcmp','strncmp','strchr','strrchr',
  'sprintf','snprintf','fprintf','fscanf','fopen','fclose','fread','fwrite',
  'feof','fseek','ftell','rewind','fflush','fgets','fputs','puts','gets',
  'getchar','putchar','exit','abort','atexit','atoi','atof','atol',
  'memcpy','memmove','memset','memcmp','abs','fabs','sqrt','pow',
  'rand','srand','time','clock','FILE','size_t','ptrdiff_t',
  // stdint
  'int8_t','int16_t','int32_t','int64_t',
  'uint8_t','uint16_t','uint32_t','uint64_t',
  'intptr_t','uintptr_t',
  // Windows API types
  'DWORD','BOOL','BYTE','WORD','LONG','ULONG','HANDLE','HWND','HDC',
  'HINSTANCE','HMODULE','LPSTR','LPCSTR','LPWSTR','LPCWSTR','WPARAM',
  'LPARAM','LRESULT','VOID','PVOID','LPVOID','WINAPI','CALLBACK','APIENTRY',
  // Windows API functions commonly used
  'GetTickCount64','GetLocalTime','GetComputerNameA','GetUserNameA',
  'GlobalMemoryStatusEx','GetDiskFreeSpaceExA','EnumProcesses',
  'CreateThread','WaitForSingleObject','CloseHandle',
  // Preprocessor
  'include','define','undef','ifdef','ifndef','endif','elif','else',
  'pragma','error','warning','line',
  // Common macros / stream names
  'stderr','stdout','stdin','STDIN_FILENO','STDOUT_FILENO','STDERR_FILENO',
  // GCC attribute names (appear inside __attribute__((...)))
  'used','noinline','noreturn','unused','packed','aligned','section',
  'visibility','deprecated','optimize','constructor','destructor',
]);

function shouldSkip(id) {
  if (RESERVED.has(id))                     return true;  // reserved word
  if (id.startsWith('__'))                  return true;  // compiler builtin (__attribute__, __extension__, etc.)
  if (/^[A-Z_][A-Z0-9_]{1,}$/.test(id))   return true;  // ALL_CAPS macro
  if (/^_[0-9a-fOl]{8}$/.test(id))         return true;  // already obfuscated (hex or lookalike)
  return false;
}

function renameLine(line, map, counter) {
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
        if (!map.has(id)) { map.set(id, rn()); counter.n++; }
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

function renameSymbols(src) {
  const map     = new Map();
  const counter = { n: 0 };

  const processed = src.split('\n').map(line => {
    // Don't touch preprocessor lines (#include, #define, etc.)
    if (line.trim().startsWith('#')) return line;
    return renameLine(line, map, counter);
  });

  return { src: processed.join('\n'), map, count: counter.n };
}

module.exports = { renameSymbols, RESERVED };
