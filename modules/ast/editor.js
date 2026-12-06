'use strict';
// Source editor — applies a list of non-overlapping byte-range replacements
// to a source string.  Edits are applied in reverse order so earlier byte
// offsets are not invalidated by later ones.
//
// Each edit: { startByte, endByte, text }
//   startByte — inclusive start (from tree-sitter node.startIndex)
//   endByte   — exclusive end   (from tree-sitter node.endIndex)
//   text      — replacement string (may be empty to delete)

/**
 * Apply edits to src.  Overlapping edits are silently skipped.
 * @param {string} src
 * @param {Array<{startByte:number, endByte:number, text:string}>} edits
 * @returns {string}
 */
function applyEdits(src, edits) {
  if (!edits || edits.length === 0) return src;

  // Sort descending by startByte so we patch from the end
  const sorted = [...edits].sort((a, b) => b.startByte - a.startByte);

  let result = src;
  let lastStart = result.length + 1; // sentinel

  for (const edit of sorted) {
    const { startByte, endByte, text } = edit;
    // Skip if overlaps a previously applied edit
    if (endByte > lastStart) continue;
    result = result.slice(0, startByte) + text + result.slice(endByte);
    lastStart = startByte;
  }
  return result;
}

module.exports = { applyEdits };
