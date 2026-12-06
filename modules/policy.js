'use strict';
// ClearShield 2.1 — Function-level protection policy
//
// Allows users to specify per-function protection levels via functionPolicies:
//   {
//     'main':   'max',      // all transforms at maximum intensity
//     'helper': 'standard', // default transforms (same as global level)
//     'debug_print': 'none' // skip all transforms for this function
//   }
//
// Policy resolution order:
//   1. Exact function name match
//   2. Glob pattern match (prefix* or *suffix)
//   3. Default ('standard')
//
// Returned opts are a modified copy of the global opts for that function.

function resolvePolicy(fnName, globalOpts, globalLevel, functionPolicies) {
  if (!functionPolicies || typeof functionPolicies !== 'object') {
    return { opts: globalOpts, level: globalLevel };
  }

  // Exact match first, then glob patterns
  let policy = functionPolicies[fnName];
  if (!policy) {
    for (const pattern of Object.keys(functionPolicies)) {
      if (pattern.endsWith('*') && fnName.startsWith(pattern.slice(0, -1))) {
        policy = functionPolicies[pattern]; break;
      }
      if (pattern.startsWith('*') && fnName.endsWith(pattern.slice(1))) {
        policy = functionPolicies[pattern]; break;
      }
    }
  }
  if (!policy) return { opts: globalOpts, level: globalLevel };

  if (policy === 'none') {
    // No transforms — return all-false opts
    const off = {};
    for (const k of Object.keys(globalOpts)) off[k] = false;
    return { opts: off, level: 1 };
  }

  if (policy === 'max') {
    return { opts: { ...globalOpts, cfg: true, mba: true, opaque: true, bcf: true,
                     indirect: true, constenc: true, vsplit: true }, level: 3 };
  }

  if (policy === 'light') {
    // Only fast transforms — no CFG
    return { opts: { ...globalOpts, cfg: false, bcf: false }, level: Math.min(globalLevel, 2) };
  }

  // 'standard' or anything else — use global opts unchanged
  return { opts: globalOpts, level: globalLevel };
}

module.exports = { resolvePolicy };
