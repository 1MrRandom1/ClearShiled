'use strict';
// IAT obfuscation: resolve common CRT functions at runtime via GetProcAddress
// instead of importing them directly. This removes them from the Import Address
// Table visible to PE analysis tools (PE-bear, dumpbin /imports, etc.).
//
// The generated header is prepended to the C source BEFORE compilation so the
// compiler sees the macro redefinitions and uses them throughout the translation unit.

// The 10 most-used CRT functions we redirect through dynamic resolution.
// Each entry: [ functionName, dllName, typeDef ]
const IAT_TARGETS = [
  ['printf',  'msvcrt.dll', 'int (*)(const char *, ...)'],
  ['fprintf', 'msvcrt.dll', 'int (*)(void *, const char *, ...)'],
  ['scanf',   'msvcrt.dll', 'int (*)(const char *, ...)'],
  ['malloc',  'msvcrt.dll', 'void *(*)(size_t)'],
  ['free',    'msvcrt.dll', 'void (*)(void *)'],
  ['memcpy',  'msvcrt.dll', 'void *(*)(void *, const void *, size_t)'],
  ['memset',  'msvcrt.dll', 'void *(*)(void *, int, size_t)'],
  ['strlen',  'msvcrt.dll', 'size_t (*)(const char *)'],
  ['fopen',   'msvcrt.dll', 'void *(*)(const char *, const char *)'],
  ['fclose',  'msvcrt.dll', 'int (*)(void *)'],
];

// Encode a function name as a stack-allocated byte array to avoid putting the
// string directly in the .rdata section where it would be trivially found.
function nameToStackBytes(name) {
  const bytes = [];
  for (let i = 0; i < name.length; i++) bytes.push('0x' + name.charCodeAt(i).toString(16).padStart(2, '0'));
  bytes.push('0x00');
  return bytes.join(',');
}

// Generate the IAT obfuscation header. Only targets functions actually used in
// the source (detected by simple substring search) to avoid unused-variable warnings.
function genIATStub(src, opts = {}) {
  if (!opts.iat) return '';

  // Filter to functions actually referenced in the source
  const targets = IAT_TARGETS.filter(([name]) => {
    // Match whole-word usage (not inside another identifier)
    const re = new RegExp(`\\b${name}\\s*\\(`);
    return re.test(src);
  });

  if (targets.length === 0) return '';

  const lines = [
    '#ifndef _CS_IAT_STUB_H',
    '#define _CS_IAT_STUB_H',
    '#ifdef _WIN32',
    '#ifndef WIN32_LEAN_AND_MEAN',
    '#define WIN32_LEAN_AND_MEAN',
    '#endif',
    '#include <windows.h>',
    '#include <stddef.h>',
    '',
    '/* ClearShield IAT stub — runtime function resolution */',
  ];

  for (const [name, dll, type] of targets) {
    const macro   = `_cs_${name}`;
    const typedef = `_cs_${name}_fn`;
    const bytes    = nameToStackBytes(name);
    const dllBytes = nameToStackBytes(dll);
    // Insert typedef name inside the (*) declarator: "int (*)(params)" → "typedef int (*name)(params);"
    // type is e.g. "int (*)(const char *, ...)" — replace "(*)" with "(*typedef_name)"
    const typedefDecl = `typedef ${type.replace('(*)', `(*${typedef})`)} ${typedef};`
      .replace(/ _cs_[a-z_]+_fn;$/, ';');  // remove duplicate name if already in the declarator
    lines.push(typedefDecl);
    lines.push(`static ${typedef} ${macro}(void) {`);
    lines.push(`  char _n[] = {${bytes}};`);
    lines.push(`  char _d[] = {${dllBytes}};`);
    lines.push(`  HMODULE _h = GetModuleHandleA(_d);`);
    lines.push(`  if (!_h) _h = LoadLibraryA(_d);`);
    lines.push(`  return (${typedef})GetProcAddress(_h, _n);`);
    lines.push(`}`);
    // Redefine the function name as a call through the resolver
    lines.push(`#define ${name} (*${macro}())`);
    lines.push('');
  }

  lines.push('#endif /* _WIN32 */');
  lines.push('#endif /* _CS_IAT_STUB_H */');
  lines.push('');

  return lines.join('\n');
}

module.exports = { genIATStub };
