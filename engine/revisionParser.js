/**
 * Pure-JS revision and engineering spec ID parser (zero @forge/* imports).
 * Hardened against:
 *   1. Cross-spec false greens (e.g. "Uses CAN-17 Rev C" clearing a BMS-402 page)
 *   2. Ordinary English plurals (e.g. "two revs of this SOP" matching "Rev S")
 */

// Single-letter revisions MUST NOT be followed by another word character (avoids "revs" -> "Rev S")
const REVISION_PATTERNS = [
  /\b(?:revision|rev\.?)\s+([A-Za-z](?![A-Za-z0-9])|\d+(?:\.\d+)*)\b/gi,
  /\bv(\d+(?:\.\d+)*)\b/gi,
];

const SPEC_ID_PATTERN = /\b([A-Z]{2,6}-\d{2,5})\b/g;

function makeSnippet(text, startIdx, matchLen, radius = 40) {
  const from = Math.max(0, startIdx - radius);
  const to = Math.min(text.length, startIdx + matchLen + radius);
  const prefix = from > 0 ? '...' : '';
  const suffix = to < text.length ? '...' : '';
  return `${prefix}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${suffix}`;
}

/**
 * Normalize a revision string for deterministic comparison.
 * e.g. "Rev. B" -> "rev b", "Revision b" -> "rev b", "v2.1" -> "v2.1", "V3" -> "v3"
 */
export function normalizeRevision(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  const revMatch = cleaned.match(/^(?:revision|rev\.?)\s+([A-Za-z]|\d+(?:\.\d+)*)$/i);
  if (revMatch) return `rev ${revMatch[1].toLowerCase()}`;
  const vMatch = cleaned.match(/^v(\d+(?:\.\d+)*)$/i);
  if (vMatch) return `v${vMatch[1].toLowerCase()}`;
  return cleaned.toLowerCase();
}

/**
 * Extract all revision mentions with normalized key and surrounding text snippet.
 */
export function extractRevisions(text) {
  if (!text || typeof text !== 'string') return [];
  const found = [];
  const seenOffsets = new Set();

  for (const basePattern of REVISION_PATTERNS) {
    const regex = new RegExp(basePattern.source, basePattern.flags);
    let match;
    while ((match = regex.exec(text)) !== null) {
      if (seenOffsets.has(match.index)) continue;
      seenOffsets.add(match.index);
      const raw = match[0];
      found.push({
        raw,
        normalized: normalizeRevision(raw),
        index: match.index,
        snippet: makeSnippet(text, match.index, raw.length),
      });
    }
  }

  return found.sort((a, b) => a.index - b.index);
}

/**
 * Extract engineering spec/document IDs (e.g. BMS-402, INV-210, PLC-88).
 */
export function extractSpecIds(text) {
  if (!text || typeof text !== 'string') return [];
  const ids = new Set();
  const regex = new RegExp(SPEC_ID_PATTERN.source, SPEC_ID_PATTERN.flags);
  let match;
  while ((match = regex.exec(text)) !== null) {
    ids.add(match[1]);
  }
  return [...ids];
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findSpecMentions(text, specId) {
  if (!text || !specId) return [];
  const re = new RegExp(`\\b${escapeRegex(specId)}\\b`, 'gi');
  const out = [];
  let match;
  while ((match = re.exec(text)) !== null) {
    out.push({ start: match.index, end: match.index + match[0].length });
  }
  return out;
}

/**
 * Return true if the period at `i` is part of an abbreviation like "Rev." or a decimal version like "v1.4".
 */
function isNonBreakingPeriod(text, i) {
  if (text[i] !== '.') return false;
  // Decimal number/version (e.g. 1.4, 2026.1)
  if (i > 0 && i + 1 < text.length && /\d/.test(text[i - 1]) && /\d/.test(text[i + 1])) {
    return true;
  }
  // Abbreviation "Rev." (preceded by word boundary)
  if (i >= 3 && text.slice(i - 3, i).toLowerCase() === 'rev') {
    const before = i - 4 >= 0 ? text[i - 4] : ' ';
    if (!/[A-Za-z0-9]/.test(before)) return true;
  }
  return false;
}

/**
 * Return the sentence/clause window bounds containing index `pos`.
 */
function sentenceBounds(text, pos) {
  let start = 0;
  for (let i = pos - 1; i >= 0; i -= 1) {
    if (text[i] === '\n' || text[i] === ';' || (text[i] === '.' && !isNonBreakingPeriod(text, i))) {
      start = i + 1;
      break;
    }
  }
  let end = text.length;
  for (let i = pos; i < text.length; i += 1) {
    if (text[i] === '\n' || text[i] === ';' || (text[i] === '.' && !isNonBreakingPeriod(text, i))) {
      end = i;
      break;
    }
  }
  return { start, end };
}

// Text ending in a document word, right before a revision label ("This SOP ", "Test Plan (").
const OWN_DOC_BEFORE_RE =
  /\b(?:sop|plan|procedure|document|doc|page|bulletin|instruction|checklist|report|manual|guide)\s*[(:,–—-]?\s*$/i;

/**
 * Filter revision mentions to ONLY those bound to `specId`:
 *  - Within the same sentence/line AND within ±80 chars of a `specId` occurrence
 *  - NOT immediately preceded (within 24 chars, same clause) by a DIFFERENT spec ID (e.g. "CAN-17 Rev C")
 */
function filterRevisionsBoundToSpec(text, mentions, specId) {
  const specUpper = specId.toUpperCase();
  const specPositions = findSpecMentions(text, specId);
  if (specPositions.length === 0) return [];

  const allSpecPositions = [];
  const allSpecRe = new RegExp(SPEC_ID_PATTERN.source, SPEC_ID_PATTERN.flags);
  let sm;
  while ((sm = allSpecRe.exec(text)) !== null) {
    allSpecPositions.push({
      id: sm[1].toUpperCase(),
      start: sm.index,
      end: sm.index + sm[0].length,
    });
  }

  return mentions.filter((m) => {
    const { start: sStart, end: sEnd } = sentenceBounds(text, m.index);

    // Must share a sentence/line and lie within ±80 chars of our target specId.
    // A revision that directly follows a document word is that document's OWN revision
    // ("This SOP Rev C follows BMS-402", "BMS-402 Test Plan Rev C") and never binds,
    // unless it is tied to the spec explicitly. Everything else keeps the wide binding,
    // so an old citation such as "Rev B limits from BMS-402" is still caught.
    const nearTarget = specPositions.some((sp) => {
      const sameSentence = sp.start >= sStart && sp.end <= sEnd;
      if (!sameSentence) return false;
      const revEnd = m.index + m.raw.length;
      const dist = m.index >= sp.end ? m.index - sp.end : sp.start >= revEnd ? sp.start - revEnd : 0;
      if (dist > 80) return false;
      // "Rev C of the BMS-402 spec" / "BMS-402 document Rev C": tied to the spec itself.
      const isExplicit =
        sp.start >= revEnd
          ? /^\s*(?:of|for)?\s*(?:the\s+)?(?:spec(?:ification)?\s+)?$/i.test(text.slice(revEnd, sp.start))
          : /^\s*(?:document|doc|page)\s*[(:,–—-]?\s*$/i.test(text.slice(sp.end, m.index));
      return isExplicit || !OWN_DOC_BEFORE_RE.test(text.slice(sStart, m.index));
    });
    if (!nearTarget) return false;

    // Reject if the closest preceding spec ID in this sentence belongs to a DIFFERENT spec (e.g. "CAN-17 Rev C")
    const precedingSpecs = allSpecPositions.filter(
      (sp) => sp.start >= sStart && sp.end <= m.index && m.index - sp.end <= 40
    );
    if (precedingSpecs.length > 0) {
      const nearestPrev = precedingSpecs[precedingSpecs.length - 1];
      if (nearestPrev.id !== specUpper) return false;
    }

    return true;
  });
}

function hasExplicitMigrationPhrasing(text, previousNorm, targetNorm) {
  if (!text || !previousNorm || !targetNorm) return false;
  const prevCore = escapeRegex(previousNorm.replace(/^(rev |v)/, ''));
  const targetCore = escapeRegex(targetNorm.replace(/^(rev |v)/, ''));
  const prevExpr = previousNorm.startsWith('v')
    ? `v${prevCore}`
    : `(?:revision|rev\\.?)\\s+${prevCore}(?![A-Za-z0-9])`;
  const targetExpr = targetNorm.startsWith('v')
    ? `v${targetCore}`
    : `(?:revision|rev\\.?)\\s+${targetCore}(?![A-Za-z0-9])`;

  const patterns = [
    new RegExp(`updated\\s+from\\s+${prevExpr}\\s+(?:to|->|→)\\s+${targetExpr}`, 'i'),
    new RegExp(`replaced\\s+${prevExpr}\\s+with\\s+${targetExpr}`, 'i'),
    new RegExp(`migrated\\s+from\\s+${prevExpr}\\s+to\\s+${targetExpr}`, 'i'),
    new RegExp(`${targetExpr}\\s+(?:supersedes|replaces)\\s+${prevExpr}`, 'i'),
    new RegExp(`${prevExpr}\\s*(?:->|→)\\s*${targetExpr}`, 'i'),
  ];

  return patterns.some((re) => re.test(text));
}

/**
 * Deterministically compare a document's live text against target & previous revisions.
 *
 * When `specId` is supplied:
 * - UPSTREAM_CHANGED: page does not name `specId` (indirect dependent — needs owner review & sign-off,
 *   NEVER cleared to VERIFIED by another spec's revision like "CAN-17 Rev C"!)
 * - VERIFIED: bound `targetRevision` near `specId` with no bound stale `previousRevision`
 *             (or explicit migration phrasing within the same sentence)
 * - NEEDS_RECHECK: bound `previousRevision` near `specId` without bound `targetRevision`
 * - AMBIGUOUS_RECHECK: both revisions bound near `specId` without explicit supersession phrasing
 * - UNVERIFIED_DEP: names `specId` with no bound revision number
 */
export function compareRevisionStatus({ text = '', specId = '', targetRevision, previousRevision }) {
  const targetNorm = normalizeRevision(targetRevision);
  const prevNorm = normalizeRevision(previousRevision);
  const allMentions = extractRevisions(text);

  let mentions = allMentions;
  if (specId && specId.trim()) {
    const cleanSpecId = specId.trim();
    const specHits = findSpecMentions(text, cleanSpecId);
    if (specHits.length === 0) {
      return {
        status: 'UPSTREAM_CHANGED',
        matchedSnippet: '',
        reason: `Depends on ${cleanSpecId} via link, but does not name ${cleanSpecId} directly — requires owner review & sign-off.`,
        targetCount: 0,
        previousCount: 0,
      };
    }
    mentions = filterRevisionsBoundToSpec(text, allMentions, cleanSpecId);
  }

  const targetMentions = targetNorm ? mentions.filter((m) => m.normalized === targetNorm) : [];
  const prevMentions = prevNorm ? mentions.filter((m) => m.normalized === prevNorm) : [];

  const hasTarget = targetMentions.length > 0;
  const hasPrev = prevMentions.length > 0;

  if (hasTarget && !hasPrev) {
    return {
      status: 'VERIFIED',
      matchedSnippet: targetMentions[0].snippet,
      reason: specId
        ? `References ${specId} at current revision (${targetRevision}) with no stale ${previousRevision || 'prior revision'} mention.`
        : `References current revision (${targetRevision}) with no stale ${previousRevision || 'prior revision'} mention.`,
      targetCount: targetMentions.length,
      previousCount: 0,
    };
  }

  if (hasTarget && hasPrev) {
    const targetSentence = sentenceBounds(text, targetMentions[0].index);
    const migrationText = text.slice(targetSentence.start, targetSentence.end);
    if (hasExplicitMigrationPhrasing(migrationText, prevNorm, targetNorm)) {
      return {
        status: 'VERIFIED',
        matchedSnippet: targetMentions[0].snippet,
        reason: `Explicitly migrated from ${previousRevision} to ${targetRevision}.`,
        targetCount: targetMentions.length,
        previousCount: prevMentions.length,
      };
    }
    return {
      status: 'AMBIGUOUS_RECHECK',
      matchedSnippet: prevMentions[0].snippet,
      reason: `Mentions both ${previousRevision} and ${targetRevision} without explicit supersession phrasing — needs human confirmation.`,
      targetCount: targetMentions.length,
      previousCount: prevMentions.length,
    };
  }

  if (hasPrev && !hasTarget) {
    return {
      status: 'NEEDS_RECHECK',
      matchedSnippet: prevMentions[0].snippet,
      reason: specId
        ? `Still references ${specId} at outdated revision (${previousRevision}) and does not mention ${targetRevision}.`
        : `Still references outdated revision (${previousRevision}) and does not mention ${targetRevision}.`,
      targetCount: 0,
      previousCount: prevMentions.length,
    };
  }

  return {
    status: 'UNVERIFIED_DEP',
    matchedSnippet: '',
    reason: specId
      ? `Names ${specId}, but neither ${previousRevision || 'prior'} nor ${targetRevision} is bound to ${specId}.`
      : `Dependent link found, but neither ${previousRevision || 'prior'} nor ${targetRevision} appears explicitly in text.`,
    targetCount: 0,
    previousCount: 0,
  };
}

/**
 * Export bound revisions strictly associated with `specId` (ignores unrelated specs like CAN-17).
 */
export function extractRevisionsBoundToSpec(text, specId) {
  if (!text || !specId) return [];
  return filterRevisionsBoundToSpec(text, extractRevisions(text), specId);
}

/**
 * Compare two normalized revisions of the same style.
 * Returns -1 (a < b), 0 (a === b), 1 (a > b), or null (incomparable styles).
 */
export function compareRevisionOrder(revA, revB) {
  const a = normalizeRevision(revA);
  const b = normalizeRevision(revB);
  if (!a || !b) return null;
  if (a === b) return 0;

  const letterA = a.match(/^rev ([a-z]+)$/);
  const letterB = b.match(/^rev ([a-z]+)$/);
  if (letterA && letterB) {
    const toNum = (s) => {
      let val = 0;
      for (let i = 0; i < s.length; i += 1) {
        val = val * 26 + (s.charCodeAt(i) - 96);
      }
      return val;
    };
    const na = toNum(letterA[1]);
    const nb = toNum(letterB[1]);
    return na < nb ? -1 : na > nb ? 1 : 0;
  }

  const numA = a.match(/^(?:rev |v)(\d+(?:\.\d+)*)$/);
  const numB = b.match(/^(?:rev |v)(\d+(?:\.\d+)*)$/);
  if (numA && numB) {
    const pa = numA[1].split('.').map(Number);
    const pb = numB[1].split('.').map(Number);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i += 1) {
      const va = pa[i] ?? 0;
      const vb = pb[i] ?? 0;
      if (va !== vb) return va < vb ? -1 : 1;
    }
    return 0;
  }

  return null;
}

/**
 * Monotonic, ambiguity-safe revision detection strictly bound to `specId`:
 *  - NEVER moves backwards to an older revision (e.g. oldest-first history tables).
 *  - Ignores unrelated spec IDs (e.g. "CAN-17 Rev C") and unassociated lines/bare letters.
 *  - If an explicit migration phrase ("updated BMS-402 from Rev B to Rev D") targets a
 *    bound revision strictly newer than `currentRevision`, accepts it cleanly.
 *  - If multiple distinct newer bound revisions appear with no clear migration target,
 *    does NOT advance and returns `{ unclear: true, reason: '...' }`.
 *
 * Returns `{ revision, changed, unclear, reason }`.
 */
export function detectLatestSpecRevision(text, specId, currentRevision = '') {
  const bound = extractRevisionsBoundToSpec(text, specId);
  if (bound.length === 0) {
    return { revision: currentRevision, changed: false, unclear: false, reason: null };
  }

  const migrationRe =
    /(?:updated|migrated)(?:\s+[A-Za-z]{2,6}-\d{2,5})?\s+from\s+(?:revision|rev\.?)\s+[A-Za-z0-9.]+\s+(?:to|->|→)\s+((?:revision|rev\.?)\s+[A-Za-z0-9.]+|v\d+(?:\.\d+)*)|(?:updated|migrated)(?:\s+[A-Za-z]{2,6}-\d{2,5})?\s+from\s+v\d+(?:\.\d+)*\s+(?:to|->|→)\s+((?:revision|rev\.?)\s+[A-Za-z0-9.]+|v\d+(?:\.\d+)*)|replaced(?:\s+[A-Za-z]{2,6}-\d{2,5})?\s+(?:(?:revision|rev\.?)\s+[A-Za-z0-9.]+|v\d+(?:\.\d+)*)\s+with\s+((?:revision|rev\.?)\s+[A-Za-z0-9.]+|v\d+(?:\.\d+)*)/gi;

  let m;
  let migrationTarget = null;
  while ((m = migrationRe.exec(text)) !== null) {
    const targetRaw = (m[1] || m[2] || m[3] || '').trim();
    const targetPos = m.index + m[0].length - targetRaw.length;
    const isBound = bound.some(
      (b) => Math.abs(b.index - targetPos) <= 4 && b.normalized === normalizeRevision(targetRaw)
    );
    if (isBound) migrationTarget = targetRaw;
  }

  if (migrationTarget) {
    const cmp = compareRevisionOrder(migrationTarget, currentRevision);
    if (cmp === 1 || (currentRevision === '' && cmp === null)) {
      return { revision: migrationTarget, changed: true, unclear: false, reason: null };
    }
    if (cmp === 0) {
      return { revision: currentRevision, changed: false, unclear: false, reason: null };
    }
    return {
      revision: currentRevision,
      changed: false,
      unclear: true,
      reason: `Migration phrasing references "${migrationTarget}", which is not newer than "${currentRevision}"; revision unclear, confirm in CalibGraph.`,
    };
  }

  // Deduplicate distinct bound revisions strictly newer than currentRevision
  const newerByNorm = new Map();
  let hasIncomparableNew = false;
  const currNorm = normalizeRevision(currentRevision);

  for (const b of bound) {
    if (b.normalized === currNorm) continue;
    const cmp = compareRevisionOrder(b.raw, currentRevision);
    if (cmp === 1) {
      if (!newerByNorm.has(b.normalized)) newerByNorm.set(b.normalized, b.raw);
    } else if (cmp === null && currentRevision !== '') {
      hasIncomparableNew = true;
      if (!newerByNorm.has(b.normalized)) newerByNorm.set(b.normalized, b.raw);
    }
  }

  const distinctNewer = [...newerByNorm.values()];
  if (distinctNewer.length === 0) {
    return { revision: currentRevision, changed: false, unclear: false, reason: null };
  }
  if (distinctNewer.length === 1 && !hasIncomparableNew) {
    return { revision: distinctNewer[0], changed: true, unclear: false, reason: null };
  }

  return {
    revision: currentRevision,
    changed: false,
    unclear: true,
    reason: `Revision unclear (${distinctNewer.join(', ')} found bound to ${specId}); confirm active revision in CalibGraph.`,
  };
}
