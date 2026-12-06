'use strict';
// ClearShield 2.2 — Function-level protection policy
//
// Protection levels:
//   none     — skip all transforms
//   light    — rename + constenc only (no CFG/BCF overhead)
//   standard — global opts unchanged (default)
//   strong   — CFG + MBA + opaque + constenc, NO bcf (balanced)
//   critical — all transforms at max intensity
//   max      — alias for critical
//
// Policy resolution order:
//   1. Source annotation: // @cs:<policy> on the line before the function
//   2. Exact function name match in functionPolicies
//   3. Glob pattern match (prefix* or *suffix)
//   4. Default ('standard')
//
// Annotations (new in 2.2):
//   // @cs:none        — skip this function entirely
//   // @cs:light       — lightweight only
//   // @cs:standard    — default
//   // @cs:strong      — balanced strong protection
//   // @cs:critical    — maximum protection
//
// extractAnnotations(src) returns { fnName: policy } from source annotations.

function resolvePolicy(fnName, globalOpts, globalLevel, functionPolicies, annotations) {
  // 1. Annotation-based override (highest priority)
  let policy;
  if (annotations && annotations[fnName]) {
    policy = annotations[fnName];
  }

  // 2+3. functionPolicies map (exact, then glob)
  if (!policy && functionPolicies && typeof functionPolicies === 'object') {
    policy = functionPolicies[fnName];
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
  }

  if (!policy) return { opts: globalOpts, level: globalLevel };

  if (policy === 'none') {
    const off = {};
    for (const k of Object.keys(globalOpts)) off[k] = false;
    return { opts: off, level: 1 };
  }

  if (policy === 'light') {
    return {
      opts: { ...globalOpts, cfg: false, mba: false, opaque: false, bcf: false,
              vsplit: false, indirect: false },
      level: 1,
    };
  }

  if (policy === 'strong') {
    return {
      opts: { ...globalOpts, cfg: true, mba: true, opaque: true, constenc: true,
              vsplit: true, bcf: false, indirect: false },
      level: Math.max(globalLevel, 2),
    };
  }

  if (policy === 'critical' || policy === 'max') {
    return {
      opts: { ...globalOpts, cfg: true, mba: true, opaque: true, bcf: true,
              indirect: true, constenc: true, vsplit: true, rename: true },
      level: 3,
    };
  }

  // 'standard' or anything else — global opts unchanged
  return { opts: globalOpts, level: globalLevel };
}

// Parse // @cs:<policy> annotations from source.
// Looks for the annotation on the line immediately preceding a function definition.
// Returns { fnName: policy } map.
function extractAnnotations(src) {
  const annotations = {};
  const lines = src.split('\n');
  const annotationRe = /\/\/\s*@cs:(\w+)/;
  const fnDefRe = /(?:static\s+|inline\s+)?(?:int|void|char|long|short|unsigned|double|float)(?:\s*\*)?\s+([a-zA-Z_]\w*)\s*\(/;
  for (let i = 0; i < lines.length - 1; i++) {
    const m = annotationRe.exec(lines[i]);
    if (!m) continue;
    // Find the first function definition on the next non-blank, non-comment line
    for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
      const fnM = fnDefRe.exec(lines[j]);
      if (fnM) {
        annotations[fnM[1]] = m[1].toLowerCase();
        break;
      }
    }
  }
  return annotations;
}

module.exports = { resolvePolicy, extractAnnotations };
