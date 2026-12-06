'use strict';
// ── ANTI-DEBUG / ANTI-OPTIMIZER MARKERS ─────────────────────────────────────

const { rs } = require('./utils');

// Source-level header: compiler directives + volatile sentinels + junk macros.
function genAntiDebugHeader() {
  const v1 = rs(), v2 = rs(), v3 = rs();
  const m1 = rs().toUpperCase(), m2 = rs().toUpperCase();

  let header = '';
  header += `#ifdef _MSC_VER\n#pragma optimize("", off)\n#pragma warning(disable: 4100 4189)\n#endif\n\n`;
  header += `#ifdef __GNUC__\n#pragma GCC optimize("O0")\n#endif\n\n`;
  header += `static volatile unsigned ${v1} = 0xDEADC0DEU;\n`;
  header += `static volatile unsigned ${v2} = 0xC0DEBABEU;\n`;
  header += `static volatile unsigned ${v3} = 0xBAADF00DU;\n\n`;
  header += `#define ${m1}(x) ((x) ^ ((x) & 0U))\n`;
  header += `#define ${m2}(a, b) ((a) | ((b) ^ (b)))\n`;
  return header;
}

// Runtime anti-debug stub (Windows x64 only).
// Uses __attribute__((constructor)) so it runs before main().
// Methods: IsDebuggerPresent, PEB NtGlobalFlag, heap flags, RDTSC timing.
function genRuntimeAntiDebug() {
  return [
    '/* ClearShield runtime anti-debug stub */',
    '#ifdef _WIN32',
    '#ifndef WIN32_LEAN_AND_MEAN',
    '#define WIN32_LEAN_AND_MEAN',
    '#endif',
    '#include <windows.h>',
    '',
    '#ifndef _CS_TIMING_THRESH',
    '#define _CS_TIMING_THRESH 10000000ULL',
    '#endif',
    '',
    'static void __attribute__((constructor, noinline)) _cs_adbg_init(void) {',
    '  /* Method 1: IsDebuggerPresent API */',
    '  if (IsDebuggerPresent()) ExitProcess(0x1337);',
    '',
    '#ifdef __x86_64__',
    '  /* Method 2: PEB NtGlobalFlag — set to 0x70 by most debuggers */',
    '  {',
    '    volatile unsigned char *peb = (unsigned char *)__readgsqword(0x60);',
    '    if (peb && (peb[0xBC] & 0x70)) ExitProcess(0x1337);',
    '  }',
    '#endif',
    '',
    '  /* Method 3: heap flags — HEAP_TAIL_CHECKING_ENABLED when debugged */',
    '  {',
    '    HANDLE heap = GetProcessHeap();',
    '    if (heap) {',
    '      volatile unsigned *flags = (unsigned *)((char *)heap + 0x70);',
    '      if (*flags & 0x40) ExitProcess(0x1337);',
    '    }',
    '  }',
    '',
    '#ifdef __x86_64__',
    '  /* Method 4: RDTSC timing — debugger inserts delays > ~3ms */',
    '  {',
    '    unsigned _lo1, _hi1, _lo2, _hi2;',
    '    __asm__ volatile ("rdtsc" : "=a"(_lo1), "=d"(_hi1));',
    '    volatile unsigned _sink = 0;',
    '    for (int _i = 0; _i < 100; _i++) _sink += (unsigned)_i;',
    '    __asm__ volatile ("rdtsc" : "=a"(_lo2), "=d"(_hi2));',
    '    unsigned long long _t1 = ((unsigned long long)_hi1 << 32) | _lo1;',
    '    unsigned long long _t2 = ((unsigned long long)_hi2 << 32) | _lo2;',
    '    if ((_t2 - _t1) > _CS_TIMING_THRESH) ExitProcess(0x1337);',
    '  }',
    '#endif',
    '}',
    '#endif /* _WIN32 */',
    '',
  ].join('\n');
}

module.exports = { genAntiDebugHeader, genRuntimeAntiDebug };
