'use strict';
// ── ANTI-DEBUG / ANTI-OPTIMIZER MARKERS ─────────────────────────────────────
//
// Three distinct outputs:
//   genAntiDebugHeader()       — compiler pragmas + volatile sentinels + junk macros
//   genRuntimeAntiDebug()      — constructor function with platform-specific checks
//   genInlineAntiDebugCheck()  — static _cs_check() for per-call-site injection
//
// Windows techniques (10 total, 4 original + 6 new):
//   1. IsDebuggerPresent API
//   2. PEB NtGlobalFlag (x64 only)
//   3. Heap flags at PEB+0x70
//   4. RDTSC timing (x64 only)
//   5. CheckRemoteDebuggerPresent
//   6. Hardware breakpoints Dr0–Dr3 via GetThreadContext
//   7. NtQueryInformationProcess DebugPort (loaded at runtime via GetProcAddress)
//   8. OutputDebugString SetLastError trick
//   9. Process enumeration via CreateToolhelp32Snapshot
//  10. Sandbox detection (SbieDll.dll, SANDBOX env var)
//
// Linux techniques (5):
//   1. ptrace PTRACE_TRACEME (static guard prevents double-call)
//   2. /proc/self/status TracerPid field scan
//   3. Parent cmdline check (/proc/<ppid>/cmdline)
//   4. clock_gettime timing (50ms threshold for 100-iteration loop)
//   5. /proc/self/exe ELF magic check
// ────────────────────────────────────────────────────────────────────────────

const { rs } = require('./utils');

function genAntiDebugHeader() {
  const v1 = rs(), v2 = rs(), v3 = rs();
  const m1 = rs().toUpperCase(), m2 = rs().toUpperCase();

  let header = '';
  // clock_gettime + struct timespec require _POSIX_C_SOURCE on Linux with -std=c11.
  // Define it before any system headers are pulled in.
  header += `#ifdef __linux__\n#ifndef _POSIX_C_SOURCE\n#define _POSIX_C_SOURCE 200809L\n#endif\n#endif\n\n`;
  header += `#ifdef _MSC_VER\n#pragma optimize("", off)\n#pragma warning(disable: 4100 4189)\n#endif\n\n`;
  header += `#ifdef __GNUC__\n#pragma GCC optimize("O0")\n#endif\n\n`;
  header += `static volatile unsigned ${v1} = 0xDEADC0DEU;\n`;
  header += `static volatile unsigned ${v2} = 0xC0DEBABEU;\n`;
  header += `static volatile unsigned ${v3} = 0xBAADF00DU;\n\n`;
  header += `#define ${m1}(x) ((x) ^ ((x) & 0U))\n`;
  header += `#define ${m2}(a, b) ((a) | ((b) ^ (b)))\n`;
  return header;
}

// Runtime anti-debug constructor — runs before main() via __attribute__((constructor)).
// Windows: 10 techniques.  Linux: 5 techniques.
function genRuntimeAntiDebug() {
  return [
    '/* ClearShield runtime anti-debug — runs before main() */',

    // ── WINDOWS ──────────────────────────────────────────────────────────────
    '#ifdef _WIN32',
    '#ifndef WIN32_LEAN_AND_MEAN',
    '#define WIN32_LEAN_AND_MEAN',
    '#endif',
    '#include <windows.h>',
    '#include <tlhelp32.h>',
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
    '  /* Method 2: PEB NtGlobalFlag — 0x70 set by heap debug flags */',
    '  {',
    '    volatile unsigned char *_peb = (unsigned char *)__readgsqword(0x60);',
    '    if (_peb && (_peb[0xBC] & 0x70)) ExitProcess(0x1337);',
    '  }',
    '#endif',
    '',

    '  /* Method 3: Heap flags at PEB+0x70 */',
    '  {',
    '    HANDLE _heap = GetProcessHeap();',
    '    if (_heap) {',
    '      volatile unsigned *_flags = (unsigned *)((char *)_heap + 0x70);',
    '      if (*_flags & 0x40) ExitProcess(0x1337);',
    '    }',
    '  }',
    '',

    '#ifdef __x86_64__',
    '  /* Method 4: RDTSC timing — single-step delays > ~3ms */',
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
    '',

    '  /* Method 5: CheckRemoteDebuggerPresent */',
    '  {',
    '    BOOL _rdbg = FALSE;',
    '    if (CheckRemoteDebuggerPresent(GetCurrentProcess(), &_rdbg) && _rdbg)',
    '      ExitProcess(0x1337);',
    '  }',
    '',

    '  /* Method 6: Hardware breakpoints — Dr0–Dr3 non-zero means BP is set */',
    '  {',
    '    HANDLE _hThr = OpenThread(THREAD_GET_CONTEXT, FALSE, GetCurrentThreadId());',
    '    if (_hThr) {',
    '      CONTEXT _ctx;',
    '      memset(&_ctx, 0, sizeof(_ctx));',
    '      _ctx.ContextFlags = CONTEXT_DEBUG_REGISTERS;',
    '      if (GetThreadContext(_hThr, &_ctx))',
    '        if (_ctx.Dr0 || _ctx.Dr1 || _ctx.Dr2 || _ctx.Dr3) ExitProcess(0x1337);',
    '      CloseHandle(_hThr);',
    '    }',
    '  }',
    '',

    '  /* Method 7: NtQueryInformationProcess DebugPort — loaded at runtime */',
    '  {',
    '    typedef LONG (WINAPI *_NtQIP_t)(HANDLE, ULONG, PVOID, ULONG, PULONG);',
    '    _NtQIP_t _NtQIP = (_NtQIP_t)(void *)GetProcAddress(',
    '      GetModuleHandleA("ntdll.dll"), "NtQueryInformationProcess");',
    '    if (_NtQIP) {',
    '      ULONG_PTR _dbgPort = 0;',
    '      if (_NtQIP(GetCurrentProcess(), 7, &_dbgPort, sizeof(_dbgPort), NULL) >= 0',
    '          && _dbgPort) ExitProcess(0x1337);',
    '    }',
    '  }',
    '',

    '  /* Method 8: OutputDebugString SetLastError trick */',
    '  /* Debugger resets LastError to 0; without debugger it stays at 5 (ERROR_ACCESS_DENIED) */',
    '  {',
    '    SetLastError(5);',
    '    OutputDebugStringA("x");',
    '    if (GetLastError() != 5) ExitProcess(0x1337);',
    '  }',
    '',

    '  /* Method 9: Process enumeration — scan for known analysis tools */',
    '  {',
    '    static const char * const _tools[] = {',
    '      "x64dbg.exe","ollydbg.exe","windbg.exe","ida.exe","ida64.exe",',
    '      "ghidra.exe","frida.exe","processhacker.exe","wireshark.exe",NULL',
    '    };',
    '    HANDLE _snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);',
    '    if (_snap != INVALID_HANDLE_VALUE) {',
    '      PROCESSENTRY32 _pe; _pe.dwSize = sizeof(_pe);',
    '      if (Process32First(_snap, &_pe)) {',
    '        do {',
    '          for (int _t = 0; _tools[_t]; _t++) {',
    '            int _tl = 0; while (_tools[_t][_tl]) _tl++;',
    '            int _nl = 0; while (_pe.szExeFile[_nl]) _nl++;',
    '            if (_nl == _tl) {',
    '              int _m = 1;',
    '              for (int _k = 0; _k < _tl; _k++)',
    '                if ((_pe.szExeFile[_k]|32) != _tools[_t][_k]) { _m = 0; break; }',
    '              if (_m) { CloseHandle(_snap); ExitProcess(0x1337); }',
    '            }',
    '          }',
    '        } while (Process32Next(_snap, &_pe));',
    '      }',
    '      CloseHandle(_snap);',
    '    }',
    '  }',
    '',

    '  /* Method 10: Sandbox detection — SbieDll.dll (Sandboxie) + SANDBOX env var */',
    '  {',
    '    if (GetModuleHandleA("SbieDll.dll") != NULL) ExitProcess(0x1337);',
    '    if (GetEnvironmentVariableA("SANDBOX", NULL, 0) > 0) ExitProcess(0x1337);',
    '  }',

    '}',  // end Windows constructor

    // ── LINUX ────────────────────────────────────────────────────────────────
    '#elif defined(__linux__)',
    '#include <sys/ptrace.h>',
    '#include <unistd.h>',
    '#include <fcntl.h>',
    '#include <time.h>',
    '#include <string.h>',
    '#include <stdlib.h>',
    '',

    'static void __attribute__((constructor, noinline)) _cs_adbg_init(void) {',

    '  /* Method 1: /proc/self/status TracerPid field.',
    '     Must run BEFORE ptrace(TRACEME) below — TRACEME sets TracerPid to parent PID,',
    '     which would make this check fire against itself. */',
    '  {',
    '    int _fd = open("/proc/self/status", O_RDONLY);',
    '    if (_fd >= 0) {',
    '      char _buf[1024]; int _n = (int)read(_fd, _buf, sizeof(_buf) - 1);',
    '      close(_fd);',
    '      if (_n > 0) {',
    '        _buf[_n] = \'\\0\';',
    '        for (int _i = 0; _i < _n - 10; _i++) {',
    '          if (_buf[_i]==\'T\'&&_buf[_i+1]==\'r\'&&_buf[_i+2]==\'a\'&&_buf[_i+3]==\'c\'&&',
    '              _buf[_i+4]==\'e\'&&_buf[_i+5]==\'r\'&&_buf[_i+6]==\'P\'&&_buf[_i+7]==\'i\'&&',
    '              _buf[_i+8]==\'d\') {',
    '            int _j = _i + 9;',
    '            while (_j < _n && (_buf[_j]==\':\'||_buf[_j]==\' \'||_buf[_j]==\'\\t\')) _j++;',
    '            if (_j < _n && _buf[_j] != \'0\') _exit(0x37);',
    '            break;',
    '          }',
    '        }',
    '      }',
    '    }',
    '  }',
    '',

    '  /* Method 2: ptrace TRACEME — returns -1 if already being traced.',
    '     Runs AFTER TracerPid check so TRACEME\'s side effect (sets TracerPid to',
    '     parent PID) does not trigger the check above. */',
    '  {',
    '    static volatile int _cs_pt = 0;',
    '    if (!_cs_pt) {',
    '      _cs_pt = 1;',
    '      if (ptrace(PTRACE_TRACEME, 0, (void *)0, (void *)0) == -1) _exit(0x37);',
    '    }',
    '  }',
    '',

    '  /* Method 3: Parent cmdline check — scan /proc/<ppid>/cmdline for debugger names */',
    '  {',
    '    char _path[64];',
    '    int _len = snprintf(_path, sizeof(_path), "/proc/%d/cmdline", (int)getppid());',
    '    if (_len > 0 && _len < (int)sizeof(_path)) {',
    '      int _fd = open(_path, O_RDONLY);',
    '      if (_fd >= 0) {',
    '        char _buf[256]; int _n = (int)read(_fd, _buf, sizeof(_buf) - 1);',
    '        close(_fd);',
    '        if (_n > 0) {',
    '          static const char * const _dbg[] = { "gdb","lldb","strace","ltrace","frida",NULL };',
    '          for (int _d = 0; _dbg[_d]; _d++) {',
    '            int _dl = 0; while (_dbg[_d][_dl]) _dl++;',
    '            for (int _i = 0; _i <= _n - _dl; _i++) {',
    '              int _m = 1;',
    '              for (int _k = 0; _k < _dl; _k++)',
    '                if (_buf[_i+_k] != _dbg[_d][_k]) { _m = 0; break; }',
    '              if (_m) _exit(0x37);',
    '            }',
    '          }',
    '        }',
    '      }',
    '    }',
    '  }',
    '',

    '  /* Method 4: clock_gettime timing.',
    '     100 XOR iterations take ~1µs normally; >50ms indicates single-step. */',
    '  {',
    '    struct timespec _t1, _t2;',
    '    clock_gettime(CLOCK_MONOTONIC, &_t1);',
    '    volatile unsigned _w = 0;',
    '    for (int _i = 0; _i < 100; _i++) _w ^= (unsigned)_i;',
    '    (void)_w;',
    '    clock_gettime(CLOCK_MONOTONIC, &_t2);',
    '    long long _ns = (_t2.tv_sec - _t1.tv_sec) * 1000000000LL',
    '                  + (_t2.tv_nsec - _t1.tv_nsec);',
    '    if (_ns > 50000000LL) _exit(0x37);',
    '  }',
    '',

    '  /* Method 5: /proc/self/exe ELF magic check.',
    '     A wiped or patched binary won\'t have the ELF header intact. */',
    '  {',
    '    int _fd = open("/proc/self/exe", O_RDONLY);',
    '    if (_fd >= 0) {',
    '      unsigned char _hdr[4];',
    '      if (read(_fd, _hdr, 4) == 4)',
    '        if (_hdr[0] != 0x7F || _hdr[1] != \'E\' || _hdr[2] != \'L\' || _hdr[3] != \'F\')',
    '          _exit(0x37);',
    '      close(_fd);',
    '    }',
    '  }',

    '}',  // end Linux constructor
    '#endif /* platform */',
    '',
  ].join('\n');
}

// Inline anti-debug check injected at call sites.
// Returned as a macro (not a function) so it lives in the header and is
// never seen by the rename pass — avoids renaming POSIX types like timespec.
// Returns { text: string, macroName: string }.
// macroName is randomly-generated ALL_CAPS (rename pass skips ALL_CAPS).
function genInlineAntiDebugCheck() {
  const { rh } = require('./utils');
  const macroName = '_CSCHK_' + rh(8).toUpperCase();

  const lines = [
    '/* ClearShield per-site anti-debug macro */',
    '#ifdef _WIN32',
    `#define ${macroName}() do { if (IsDebuggerPresent()) ExitProcess(0x1337); } while(0)`,
    '#elif defined(__linux__)',
    `#define ${macroName}() do { \\`,
    '  struct timespec _mct1, _mct2; \\',
    '  clock_gettime(CLOCK_MONOTONIC, &_mct1); \\',
    '  volatile unsigned _mcw = 0; \\',
    '  for (int _mci = 0; _mci < 100; _mci++) _mcw ^= (unsigned)_mci; \\',
    '  (void)_mcw; \\',
    '  clock_gettime(CLOCK_MONOTONIC, &_mct2); \\',
    '  long long _mcn = (_mct2.tv_sec - _mct1.tv_sec) * 1000000000LL \\',
    '    + (_mct2.tv_nsec - _mct1.tv_nsec); \\',
    '  if (_mcn > 50000000LL) _exit(0x37); \\',
    '} while(0)',
    '#else',
    `#define ${macroName}() do {} while(0)`,
    '#endif',
    '',
  ];

  return { text: lines.join('\n'), macroName };
}

module.exports = { genAntiDebugHeader, genRuntimeAntiDebug, genInlineAntiDebugCheck };
