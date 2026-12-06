'use strict';
// PE .text section FNV-1a hasher.
// Used by compiler.js two-pass integrity build: compile with placeholder hash,
// compute actual .text hash with this module, recompile with real hash embedded.
//
// The runtime stub in modules/binary/integrity.js checks:
//   hash(base + .text VirtualAddress, .text SizeOfRawData) === _cs_expected
//
// At build time we hash the same bytes from the file: PointerToRawData..+SizeOfRawData.
// static const _cs_expected is in .rdata (not .text), so the hash is stable
// across the two passes — only .rdata changes between passes, not .text.

const fs = require('fs');

function u16le(buf, off) { return buf.readUInt16LE(off); }
function u32le(buf, off) { return buf.readUInt32LE(off); }

// FNV-1a 32-bit over buf[offset..offset+length-1].
// Matches the runtime implementation in integrity.js.
function fnv1a32(buf, offset, length) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < length; i++) {
    h = (Math.imul(h ^ buf[offset + i], 16777619)) >>> 0;
  }
  return h;
}

// Extract the FNV-1a hash of the .text section from a Windows PE executable.
// Returns a uint32 hash, or 0 if the section is not found or the file is not
// a valid PE32/PE32+ executable.
function fnv1aTextSection(exePath) {
  let buf;
  try { buf = fs.readFileSync(exePath); }
  catch (_) { return 0; }

  // DOS header: MZ + e_lfanew at 0x3C
  if (buf.length < 0x40) return 0;
  if (buf[0] !== 0x4D || buf[1] !== 0x5A) return 0; // 'MZ'
  const peOff = u32le(buf, 0x3C);
  if (peOff + 24 > buf.length) return 0;

  // PE signature: 'PE\0\0'
  if (buf[peOff]   !== 0x50 || buf[peOff+1] !== 0x45 ||
      buf[peOff+2] !== 0x00 || buf[peOff+3] !== 0x00) return 0;

  const coffOff      = peOff + 4;
  const numSections  = u16le(buf, coffOff + 2);
  const optHdrSize   = u16le(buf, coffOff + 16);

  // Section table starts after COFF header (20 bytes) + optional header
  const secTableOff  = coffOff + 20 + optHdrSize;

  for (let i = 0; i < numSections; i++) {
    const s = secTableOff + i * 40;
    if (s + 40 > buf.length) break;

    // Section Name: 8 bytes, null-padded
    let name = '';
    for (let k = 0; k < 8; k++) {
      if (buf[s + k] === 0) break;
      name += String.fromCharCode(buf[s + k]);
    }

    if (name === '.text') {
      const rawSize = u32le(buf, s + 16); // SizeOfRawData
      const rawOff  = u32le(buf, s + 20); // PointerToRawData
      if (rawOff === 0 || rawSize === 0) return 0;
      if (rawOff + rawSize > buf.length) return 0;
      return fnv1a32(buf, rawOff, rawSize);
    }
  }
  return 0; // .text section not found
}

module.exports = { fnv1aTextSection };
