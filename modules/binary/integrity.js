'use strict';
// .text section integrity check injected as a C source prologue.
// At process startup, the check hashes the loaded .text section using FNV-1a
// and compares it against an expected value. The expected value is computed
// after the first compilation and embedded on a second pass.
//
// When opts.integrity === true, buildBinary() does two compile passes:
//   Pass 1: compile with EXPECTED_HASH = 0 → compute actual hash → record it
//   Pass 2: recompile with the real hash substituted in
//
// The runtime check uses PE header walking to find .text boundaries — no
// linker script needed, works on MinGW/MSYS2 out of the box.

const HASH_PLACEHOLDER = '0x00000000UL';

function genIntegrityStub(opts = {}) {
  if (!opts.integrity) return '';

  return [
    '/* ClearShield integrity check — detects binary patches */',
    '#ifdef _WIN32',
    '#ifndef WIN32_LEAN_AND_MEAN',
    '#define WIN32_LEAN_AND_MEAN',
    '#endif',
    '#include <windows.h>',
    '#include <string.h>',
    '',
    'static unsigned long _cs_fnv1a_range(const unsigned char *p, size_t n) {',
    '  unsigned long h = 2166136261UL;',
    '  for (size_t i = 0; i < n; ++i)',
    '    h = (h ^ p[i]) * 16777619UL;',
    '  return h;',
    '}',
    '',
    'static void __attribute__((constructor, noinline)) _cs_integrity_check(void) {',
    '  static const unsigned long _cs_expected = ' + HASH_PLACEHOLDER + ';',
    '  if (_cs_expected == 0UL) return; /* not yet activated (pass 1) */',
    '  HMODULE base = GetModuleHandleA(NULL);',
    '  if (!base) return;',
    '  IMAGE_DOS_HEADER *dos = (IMAGE_DOS_HEADER *)base;',
    '  IMAGE_NT_HEADERS *nt  = (IMAGE_NT_HEADERS *)((char *)base + dos->e_lfanew);',
    '  IMAGE_SECTION_HEADER *sec = IMAGE_FIRST_SECTION(nt);',
    '  for (int _i = 0; _i < nt->FileHeader.NumberOfSections; ++_i, ++sec) {',
    '    if (memcmp(sec->Name, ".text", 5) == 0) {',
    '      const unsigned char *text = (const unsigned char *)base + sec->VirtualAddress;',
    '      unsigned long h = _cs_fnv1a_range(text, sec->SizeOfRawData);',
    '      if (h != _cs_expected) ExitProcess(0xDEAD1337UL);',
    '      return;',
    '    }',
    '  }',
    '}',
    '#endif /* _WIN32 */',
    '',
  ].join('\n');
}

// Substitute the actual FNV-1a hash into the placeholder.
// Called by buildBinary() after computing the hash of the first-pass binary.
function substituteHash(src, hashU32) {
  const hex = '0x' + (hashU32 >>> 0).toString(16).toUpperCase().padStart(8, '0') + 'UL';
  return src.replace(HASH_PLACEHOLDER, hex);
}

module.exports = { genIntegrityStub, substituteHash, HASH_PLACEHOLDER };
