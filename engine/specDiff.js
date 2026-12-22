/**
 * Pure-JS number-aware spec diff, cosmetic-edit filter, and unit-converted
 * revision+value cross-check (zero @forge/* imports).
 *
 * Supported unit conversions (with rounding tolerance):
 *   - °C <-> °F   (canonical: °C)
 *   - Nm <-> ft-lb (canonical: Nm)
 *   - bar <-> psi (canonical: bar)
 *   - mm <-> in   (canonical: mm)
 */

const NUMBER_UNIT_REGEX =
  /\b(\d+(?:\.\d+)?)\s*(°C|°F|degC|degF|C|F|K|mV|kV|V|mA|A|mW|kW|MW|W|ms|us|s|Hz|kHz|MHz|ft-lb|ft·lb|lb-ft|N·m|Nm|bar|kPa|MPa|psi|mm|cm|in|m|kg|g|%|rpm)?\b/gi;

const SUPPORTED_UNIT_REGEX =
  /(\d+(?:\.\d+)?)\s*(°\s*C|°\s*F|deg\s*C|deg\s*F|(?<![A-Za-z])C(?![A-Za-z])|(?<![A-Za-z])F(?![A-Za-z])|ft-?lb|ft·lb|lb-?ft|N·?m|Nm|bar|psi|mm|in(?![A-Za-z]))/gi;

const PARAMETER_KEYWORDS = [
  'cutoff',
  'cut-off',
  'temperature',
  'thermal',
  'temp',
  'storage',
  'ambient',
  'operating',
  'charge',
  'discharge',
  'torque',
  'pressure',
  'clearance',
  'thickness',
  'gap',
  'length',
  'width',
  'diameter',
  'limit',
  'threshold',
];

function normalizeForCosmetic(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function normalizeUnitFamily(rawUnit) {
  const u = String(rawUnit || '').replace(/\s+/g, '').toLowerCase();
  if (u === '°c' || u === 'degc' || u === 'c') return { family: 'temp', unit: '°C' };
  if (u === '°f' || u === 'degf' || u === 'f') return { family: 'temp', unit: '°F' };
  if (u === 'nm' || u === 'n·m') return { family: 'torque', unit: 'Nm' };
  if (u === 'ft-lb' || u === 'ftlb' || u === 'ft·lb' || u === 'lb-ft' || u === 'lbft') {
    return { family: 'torque', unit: 'ft-lb' };
  }
  if (u === 'bar') return { family: 'pressure', unit: 'bar' };
  if (u === 'psi') return { family: 'pressure', unit: 'psi' };
  if (u === 'mm') return { family: 'length', unit: 'mm' };
  if (u === 'in') return { family: 'length', unit: 'in' };
  return null;
}

export function convertToCanonical(value, rawUnit) {
  const num = Number(value);
  const info = normalizeUnitFamily(rawUnit);
  if (!Number.isFinite(num) || !info) return null;

  switch (info.unit) {
    case '°C':
      return { family: 'temp', value: num, canonicalUnit: '°C' };
    case '°F':
      return { family: 'temp', value: ((num - 32) * 5) / 9, canonicalUnit: '°C' };
    case 'Nm':
      return { family: 'torque', value: num, canonicalUnit: 'Nm' };
    case 'ft-lb':
      return { family: 'torque', value: num * 1.355818, canonicalUnit: 'Nm' };
    case 'bar':
      return { family: 'pressure', value: num, canonicalUnit: 'bar' };
    case 'psi':
      return { family: 'pressure', value: num * 0.0689476, canonicalUnit: 'bar' };
    case 'mm':
      return { family: 'length', value: num, canonicalUnit: 'mm' };
    case 'in':
      return { family: 'length', value: num * 25.4, canonicalUnit: 'mm' };
    default:
      return null;
  }
}

function decimalsOfNumber(val) {
  if (typeof val?.raw === 'string') {
    const m = val.raw.match(/(-?\d+(?:\.(\d+))?)/);
    if (m) return m[2] ? m[2].length : 0;
  }
  if (Number.isFinite(val?.num)) {
    const s = String(val.num);
    const dot = s.indexOf('.');
    return dot === -1 ? 0 : s.length - dot - 1;
  }
  return 0;
}

function halfLastDigitCanonical(val) {
  const dec = decimalsOfNumber(val);
  const halfStep = 0.5 * Math.pow(10, -dec);
  switch (val?.unit) {
    case '°F':
      return halfStep * (5 / 9);
    case 'ft-lb':
      return halfStep * 1.355818;
    case 'psi':
      return halfStep * 0.0689476;
    case 'in':
      return halfStep * 25.4;
    default:
      return halfStep;
  }
}

/**
 * Compare two physical measurements.
 * - Same unit: must be equal (1e-6).
 * - Different units: tolerance is half of the last digit shown converted to the canonical
 *   unit, taking the larger of the two values' tolerances (e.g. "0.08 in" => +/-0.005 in).
 */
export function areEquivalentValues(valA, valB) {
  const a =
    typeof valA?.family === 'string' && Number.isFinite(valA?.value)
      ? valA
      : convertToCanonical(valA?.num, valA?.unit);
  const b =
    typeof valB?.family === 'string' && Number.isFinite(valB?.value)
      ? valB
      : convertToCanonical(valB?.num, valB?.unit);
  if (!a || !b || a.family !== b.family) return false;
  const diff = Math.abs(a.value - b.value);

  const unitA = valA?.unit || a.canonicalUnit;
  const unitB = valB?.unit || b.canonicalUnit;
  if (unitA && unitB && String(unitA).toLowerCase() === String(unitB).toLowerCase()) {
    return diff <= 1e-6;
  }

  const tolA = halfLastDigitCanonical({ num: valA?.num ?? a.value, unit: unitA, raw: valA?.raw });
  const tolB = halfLastDigitCanonical({ num: valB?.num ?? b.value, unit: unitB, raw: valB?.raw });
  return diff <= Math.max(tolA, tolB);
}

export function extractValueMentions(text) {
  const src = String(text || '');
  const out = [];
  const re = new RegExp(SUPPORTED_UNIT_REGEX.source, SUPPORTED_UNIT_REGEX.flags);
  let m;
  while ((m = re.exec(src)) !== null) {
    const prev = m.index > 0 ? src[m.index - 1] : '';
    const next = m.index + m[0].length < src.length ? src[m.index + m[0].length] : '';
    if (prev === '-' || next === '-' || prev === '–' || next === '–' || prev === '—' || next === '—' || prev === '/' || next === '/') continue;
    // Skip bare "50 C" when preceded by "Rev " or "Model " etc. (single-letter guard)
    const unitInfo = normalizeUnitFamily(m[2]);
    if (!unitInfo) continue;
    const num = Number(m[1]);
    if (!Number.isFinite(num)) continue;
    const canonical = convertToCanonical(num, unitInfo.unit);
    if (!canonical) continue;

    out.push({
      raw: m[0].replace(/\s+/g, ' ').trim(),
      num,
      unit: unitInfo.unit,
      family: canonical.family,
      canonicalValue: canonical.value,
      index: m.index,
      end: m.index + m[0].length,
    });
  }
  return out;
}

function extractNumericTokens(text) {
  const out = [];
  const src = String(text || '');
  const re = new RegExp(NUMBER_UNIT_REGEX.source, NUMBER_UNIT_REGEX.flags);
  let m;
  while ((m = re.exec(src)) !== null) {
    const prev = m.index > 0 ? src[m.index - 1] : '';
    const next = m.index + m[0].length < src.length ? src[m.index + m[0].length] : '';
    if (prev === '-' || next === '-' || prev === '–' || next === '–' || prev === '—' || next === '—' || prev === '/' || next === '/') continue;
    const raw = m[0].trim();
    const num = m[1];
    const unit = (m[2] || '').trim();
    if (!unit && /^(20[2-3]\d)$/.test(num)) continue;
    if (!unit && !num.includes('.') && raw.length === 1) continue;
    out.push({ raw, num, unit, index: m.index });
  }
  return out;
}

function splitSentences(text) {
  return String(text || '')
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9\[])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clauseWindow(text, pos) {
  const src = String(text || '');
  let start = 0;
  for (let i = pos - 1; i >= 0; i -= 1) {
    if (src[i] === '\n' || src[i] === '|' || src[i] === ';' || src[i] === '.') {
      // Do not break on decimals like 52.5 or "Rev."
      if (src[i] === '.' && i > 0 && i + 1 < src.length && /\d/.test(src[i - 1]) && /\d/.test(src[i + 1])) continue;
      if (src[i] === '.' && i >= 3 && src.slice(i - 3, i).toLowerCase() === 'rev') continue;
      start = i + 1;
      break;
    }
  }
  let end = src.length;
  for (let i = pos; i < src.length; i += 1) {
    if (src[i] === '\n' || src[i] === '|' || src[i] === ';' || src[i] === '.') {
      if (src[i] === '.' && i > 0 && i + 1 < src.length && /\d/.test(src[i - 1]) && /\d/.test(src[i + 1])) continue;
      if (src[i] === '.' && i >= 3 && src.slice(i - 3, i).toLowerCase() === 'rev') continue;
      end = i;
      break;
    }
  }
  return src.slice(start, end);
}

function tableRowOrLine(text, pos) {
  const src = String(text || '');
  const lineStart = src.lastIndexOf('\n', pos - 1) + 1;
  const lineEnd = src.indexOf('\n', pos);
  return src.slice(lineStart, lineEnd === -1 ? src.length : lineEnd);
}

function localClauseWindow(text, pos) {
  const src = String(text || '');
  let start = 0;
  for (let i = pos - 1; i >= 0; i -= 1) {
    if (src[i] === '\n' || src[i] === '|' || src[i] === ';' || src[i] === ',' || src[i] === '.') {
      if (src[i] === '.' && i > 0 && i + 1 < src.length && /\d/.test(src[i - 1]) && /\d/.test(src[i + 1])) continue;
      if (src[i] === '.' && i >= 3 && src.slice(i - 3, i).toLowerCase() === 'rev') continue;
      start = i + 1;
      break;
    }
  }
  let end = src.length;
  for (let i = pos; i < src.length; i += 1) {
    if (src[i] === '\n' || src[i] === '|' || src[i] === ';' || src[i] === ',' || src[i] === '.') {
      if (src[i] === '.' && i > 0 && i + 1 < src.length && /\d/.test(src[i - 1]) && /\d/.test(src[i + 1])) continue;
      if (src[i] === '.' && i >= 3 && src.slice(i - 3, i).toLowerCase() === 'rev') continue;
      end = i;
      break;
    }
  }
  return src.slice(start, end);
}

function findNearbyParameters(text, pos) {
  const win = clauseWindow(text, pos).toLowerCase();
  return PARAMETER_KEYWORDS.filter((kw) => win.includes(kw));
}

function findLocalParameters(text, pos) {
  const win = localClauseWindow(text, pos).toLowerCase();
  return PARAMETER_KEYWORDS.filter((kw) => win.includes(kw));
}

function countParamOverlap(a = [], b = []) {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  let count = 0;
  for (const kw of a) {
    if (setB.has(kw)) count += 1;
  }
  return count;
}

/**
 * Compare old and new spec text, detecting cosmetic-only changes and extracting
 * readable numeric changes (e.g. "52 C (was 55 C)").
 */
export function computeNumberAwareDiff(oldText = '', newText = '') {
  const oldNorm = normalizeForCosmetic(oldText);
  const newNorm = normalizeForCosmetic(newText);
  const identicalRaw = String(oldText || '') === String(newText || '');
  const isCosmeticOnly = !identicalRaw && oldNorm === newNorm;

  if (identicalRaw || isCosmeticOnly) {
    return {
      hasMeaningfulChange: false,
      isCosmeticOnly,
      numericChanges: [],
      addedLines: [],
      removedLines: [],
      summary: isCosmeticOnly ? 'Cosmetic formatting change only (ignored).' : 'No text change detected.',
    };
  }

  const oldNums = extractNumericTokens(oldText).map((t) => ({
    ...t,
    localParams: findLocalParameters(oldText, t.index),
  }));
  const newNums = extractNumericTokens(newText).map((t) => ({
    ...t,
    localParams: findLocalParameters(newText, t.index),
  }));
  const numericChanges = [];
  const usedOldIdx = new Set();
  const usedNewIdx = new Set();

  // Pass 1: set aside every exact unchanged match FIRST (preferring shared local parameter keyword).
  for (let oi = 0; oi < oldNums.length; oi += 1) {
    const oldTok = oldNums[oi];
    let bestIdx = -1;
    let bestOverlap = -1;
    for (let ni = 0; ni < newNums.length; ni += 1) {
      if (usedNewIdx.has(ni)) continue;
      const n = newNums[ni];
      if (n.unit.toLowerCase() !== oldTok.unit.toLowerCase() || n.num !== oldTok.num) continue;
      const overlap = countParamOverlap(oldTok.localParams, n.localParams);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestIdx = ni;
      }
    }
    if (bestIdx >= 0) {
      usedOldIdx.add(oi);
      usedNewIdx.add(bestIdx);
    }
  }

  // Pass 2a: pair leftovers with same unit preferring highest local parameter keyword overlap (> 0).
  const leftoverOld = oldNums
    .map((tok, oi) => ({ tok, oi }))
    .filter(({ oi }) => !usedOldIdx.has(oi));

  for (const { tok: oldTok, oi } of leftoverOld) {
    let bestIdx = -1;
    let bestOverlap = 0;
    for (let ni = 0; ni < newNums.length; ni += 1) {
      if (usedNewIdx.has(ni)) continue;
      const n = newNums[ni];
      if (n.unit.toLowerCase() !== oldTok.unit.toLowerCase() || n.num === oldTok.num) continue;
      const overlap = countParamOverlap(oldTok.localParams, n.localParams);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestIdx = ni;
      }
    }
    if (bestIdx >= 0) {
      const newTok = newNums[bestIdx];
      usedOldIdx.add(oi);
      usedNewIdx.add(bestIdx);
      numericChanges.push({
        from: oldTok.raw,
        to: newTok.raw,
        unit: newTok.unit,
        summary: `${newTok.raw} (was ${oldTok.raw})`,
      });
    }
  }

  // Pass 2b: pair remaining leftovers by same unit in order.
  for (const { tok: oldTok, oi } of leftoverOld) {
    if (usedOldIdx.has(oi)) continue;
    const sameUnitIdx = newNums.findIndex(
      (n, idx) => !usedNewIdx.has(idx) && n.unit.toLowerCase() === oldTok.unit.toLowerCase() && n.num !== oldTok.num
    );
    if (sameUnitIdx >= 0) {
      const newTok = newNums[sameUnitIdx];
      usedOldIdx.add(oi);
      usedNewIdx.add(sameUnitIdx);
      numericChanges.push({
        from: oldTok.raw,
        to: newTok.raw,
        unit: newTok.unit,
        summary: `${newTok.raw} (was ${oldTok.raw})`,
      });
    }
  }

  const oldLines = splitSentences(oldText);
  const newLines = splitSentences(newText);
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);
  const removedLines = oldLines.filter((l) => !newSet.has(l)).slice(0, 5);
  const addedLines = newLines.filter((l) => !oldSet.has(l)).slice(0, 5);

  const significantWords = (sentence) =>
    new Set(
      normalizeForCosmetic(sentence)
        .split(/\s+/)
        .filter((w) => w.length >= 3)
    );

  const changedSentences = [];
  const usedAdded = new Set();
  for (const rem of removedLines) {
    const remWords = significantWords(rem);
    let bestIdx = -1;
    let bestShared = 1; // require >= 2 shared significant words to pair as "changed"
    for (let ai = 0; ai < addedLines.length; ai += 1) {
      if (usedAdded.has(ai)) continue;
      const addWords = significantWords(addedLines[ai]);
      let shared = 0;
      for (const w of remWords) {
        if (addWords.has(w)) shared += 1;
      }
      if (shared > bestShared) {
        bestShared = shared;
        bestIdx = ai;
      }
    }
    if (bestIdx >= 0) {
      usedAdded.add(bestIdx);
      changedSentences.push({
        kind: 'changed',
        before: rem.slice(0, 140),
        after: addedLines[bestIdx].slice(0, 140),
      });
    } else {
      changedSentences.push({ kind: 'removed', text: rem.slice(0, 140) });
    }
  }
  for (let ai = 0; ai < addedLines.length; ai += 1) {
    if (!usedAdded.has(ai)) {
      changedSentences.push({ kind: 'added', text: addedLines[ai].slice(0, 140) });
    }
  }

  const summary =
    numericChanges.length > 0
      ? `Spec changed: ${numericChanges.map((c) => c.summary).join(', ')}`
      : addedLines.length > 0
      ? `Spec text updated (${addedLines.length} changed segment(s)).`
      : 'Spec text updated.';

  return {
    hasMeaningfulChange: true,
    isCosmeticOnly: false,
    numericChanges,
    addedLines,
    removedLines,
    changedSentences: changedSentences.slice(0, 6),
    summary,
  };
}

/**
 * Revision + value cross-check for direct citers only:
 * Compares dependent text against numeric parameter changes between the stored
 * per-revision baseline (`baselineText` at `previousRevision`) and `currentSpecText`.
 *
 * Returns:
 *   - `{ status: 'VALUE_MISMATCH', ... }` if old value (or unit-converted equivalent)
 *     appears in the same sentence or table row as `specId` or the parameter keyword.
 *   - `{ status: 'AMBIGUOUS_RECHECK', ... }` if old value appears elsewhere in the page
 *     (not bound to `specId` or the parameter name).
 *   - `{ status: 'OK' }` if no stale baseline values remain.
 */
const RANGE_UNIT_REGEX =
  /(-?\d+(?:\.\d+)?)\s*(?:[-–—]|to)\s*(-?\d+(?:\.\d+)?)\s*(°\s*C|°\s*F|deg\s*C|deg\s*F|(?<![A-Za-z])C(?![A-Za-z])|(?<![A-Za-z])F(?![A-Za-z])|ft-?lb|ft·lb|lb-?ft|N·?m|Nm|bar|psi|mm|in(?![A-Za-z]))/gi;

export function extractRangeMentions(text) {
  const src = String(text || '');
  const out = [];
  const re = new RegExp(RANGE_UNIT_REGEX.source, RANGE_UNIT_REGEX.flags);
  let m;
  while ((m = re.exec(src)) !== null) {
    const unitInfo = normalizeUnitFamily(m[3]);
    if (!unitInfo) continue;
    const low = Number(m[1]);
    const high = Number(m[2]);
    if (!Number.isFinite(low) || !Number.isFinite(high)) continue;
    const canonLow = convertToCanonical(low, unitInfo.unit);
    const canonHigh = convertToCanonical(high, unitInfo.unit);
    if (!canonLow || !canonHigh) continue;
    out.push({
      raw: m[0].replace(/\s+/g, ' ').trim(),
      rawLow: m[1],
      rawHigh: m[2],
      low,
      high,
      unit: unitInfo.unit,
      family: canonLow.family,
      canonicalLow: canonLow.value,
      canonicalHigh: canonHigh.value,
      index: m.index,
      end: m.index + m[0].length,
    });
  }
  return out;
}

function convertFromCanonical(canonicalValue, targetUnit) {
  switch (targetUnit) {
    case '°C':
      return canonicalValue;
    case '°F':
      return (canonicalValue * 9) / 5 + 32;
    case 'Nm':
      return canonicalValue;
    case 'ft-lb':
      return canonicalValue / 1.355818;
    case 'bar':
      return canonicalValue;
    case 'psi':
      return canonicalValue / 0.0689476;
    case 'mm':
      return canonicalValue;
    case 'in':
      return canonicalValue / 25.4;
    default:
      return null;
  }
}

export function computeSuggestedFixReplacement({ matchedValue, matchedUnit, oldVal, newVal, matchedSnippet }) {
  const from = String(matchedValue || '').trim();
  if (!from) return null;
  const snippet = String(matchedSnippet || '').trim().slice(0, 120);
  const sameUnit =
    matchedUnit && newVal?.unit && String(matchedUnit).toLowerCase() === String(newVal.unit).toLowerCase();
  if (sameUnit) {
    return {
      from,
      to: newVal.raw,
      specValue: newVal.raw,
      unitConverted: false,
      label: `Replace "${from}" with "${newVal.raw}" in: "…${snippet}…"`,
    };
  }
  const convertedNum = convertFromCanonical(newVal?.canonicalValue, matchedUnit);
  if (Number.isFinite(convertedNum)) {
    const targetCanonical = Number(newVal?.canonicalValue);
    const maxRelErr = Math.max(1e-6, Math.abs(targetCanonical) * 0.005);
    const startDecimals = matchedUnit === 'in' ? 2 : 1;
    let chosenNum = null;
    for (let decimals = startDecimals; decimals <= 4; decimals += 1) {
      const candidate = Number(convertedNum.toFixed(decimals));
      const roundTrip = convertToCanonical(candidate, matchedUnit);
      if (roundTrip && Math.abs(roundTrip.value - targetCanonical) <= maxRelErr) {
        chosenNum = candidate;
        break;
      }
    }
    if (chosenNum === null) {
      return null;
    }
    const unitMatch = from.match(/\d+(?:\.\d+)?\s*(.+)$/);
    const nativeUnit = unitMatch ? unitMatch[1].trim() : matchedUnit;
    const convertedStr = `${chosenNum} ${nativeUnit}`;
    return {
      from,
      to: convertedStr,
      specValue: newVal.raw,
      unitConverted: true,
      label: `Replace "${from}" with "${convertedStr}" (spec: ${newVal.raw}) in: "…${snippet}…"`,
    };
  }
  return {
    from,
    to: newVal.raw,
    specValue: newVal.raw,
    unitConverted: false,
    label: `Replace "${from}" (${oldVal.raw}) with "${newVal.raw}" in: "…${snippet}…"`,
  };
}

export function formatSuggestedFix(args) {
  return computeSuggestedFixReplacement(args)?.label || '';
}

export function checkValueMismatch({
  dependentText = '',
  specId = '',
  baselineText = '',
  currentSpecText = '',
}) {
  if (!dependentText || !baselineText || !currentSpecText) {
    return { status: 'OK' };
  }

  const oldVals = extractValueMentions(baselineText).map((v) => ({
    ...v,
    localParams: findLocalParameters(baselineText, v.index),
  }));
  const newVals = extractValueMentions(currentSpecText).map((v) => ({
    ...v,
    localParams: findLocalParameters(currentSpecText, v.index),
  }));
  if (oldVals.length === 0 || newVals.length === 0) {
    return { status: 'OK' };
  }

  const usedOld = new Set();
  const usedNew = new Set();
  const changedPairs = [];

  // Pass 1: Remove every value present in BOTH baseline and current spec (same family, equivalent).
  // Prefer pairing those that share a nearby parameter keyword when duplicates exist.
  for (let oi = 0; oi < oldVals.length; oi += 1) {
    const ov = oldVals[oi];
    let bestIdx = -1;
    let bestOverlap = -1;
    for (let ni = 0; ni < newVals.length; ni += 1) {
      if (usedNew.has(ni)) continue;
      const nv = newVals[ni];
      if (
        !areEquivalentValues(
          { num: ov.num, unit: ov.unit, raw: ov.raw },
          { num: nv.num, unit: nv.unit, raw: nv.raw }
        )
      ) {
        continue;
      }
      const overlap = countParamOverlap(ov.localParams, nv.localParams);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestIdx = ni;
      }
    }
    if (bestIdx >= 0) {
      usedOld.add(oi);
      usedNew.add(bestIdx);
    }
  }

  // Pass 2: Pair only leftovers of the same family.
  const leftoverOld = oldVals
    .map((val, oi) => ({ val, oi }))
    .filter(({ oi }) => !usedOld.has(oi));

  // Sub-pass 2a: prefer pairs sharing the highest local parameter keyword overlap (> 0).
  for (const { val: ov, oi } of leftoverOld) {
    let bestIdx = -1;
    let bestOverlap = 0;
    for (let ni = 0; ni < newVals.length; ni += 1) {
      if (usedNew.has(ni)) continue;
      const nv = newVals[ni];
      if (nv.family !== ov.family) continue;
      const overlap = countParamOverlap(ov.localParams, nv.localParams);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestIdx = ni;
      }
    }
    if (bestIdx >= 0) {
      const nv = newVals[bestIdx];
      usedOld.add(oi);
      usedNew.add(bestIdx);
      changedPairs.push({
        oldVal: ov,
        newVal: nv,
        params: [...new Set([...ov.localParams, ...nv.localParams])],
      });
    }
  }

  // Sub-pass 2b: pair remaining leftovers with the first unused value of the same family.
  for (const { val: ov, oi } of leftoverOld) {
    if (usedOld.has(oi)) continue;
    const sameFamIdx = newVals.findIndex(
      (nv, idx) => !usedNew.has(idx) && nv.family === ov.family
    );
    if (sameFamIdx >= 0) {
      const nv = newVals[sameFamIdx];
      usedOld.add(oi);
      usedNew.add(sameFamIdx);
      changedPairs.push({
        oldVal: ov,
        newVal: nv,
        params: [...new Set([...ov.localParams, ...nv.localParams])],
      });
    }
  }

  if (changedPairs.length === 0) {
    return { status: 'OK' };
  }

  const depRanges = extractRangeMentions(dependentText);
  const depVals = extractValueMentions(dependentText).filter(
    (dv) => !depRanges.some((r) => dv.index < r.end && dv.end > r.index)
  );
  const specUpper = String(specId || '').toUpperCase();
  let ambiguousHit = null;

  for (const pair of changedPairs) {
    const depOldHits = depVals.filter((dv) =>
      areEquivalentValues(
        { num: dv.num, unit: dv.unit, raw: dv.raw },
        { num: pair.oldVal.num, unit: pair.oldVal.unit, raw: pair.oldVal.raw }
      )
    );
    if (depOldHits.length === 0) continue;

    // If the dependent explicitly mentions the NEW value inside migration phrasing ("from 55 C to 52 C"), skip
    const depHasNew = depVals.some((dv) =>
      areEquivalentValues(
        { num: dv.num, unit: dv.unit, raw: dv.raw },
        { num: pair.newVal.num, unit: pair.newVal.unit, raw: pair.newVal.raw }
      )
    );

    for (const hit of depOldHits) {
      const row = tableRowOrLine(dependentText, hit.index);
      const rowUpper = row.toUpperCase();
      const rowLower = row.toLowerCase();
      if (depHasNew && /(?:updated|changed|was|from|replaced|migrated)/i.test(row)) {
        continue;
      }

      const sharesSpec = specUpper && rowUpper.includes(specUpper);
      const sharesParam = pair.params.some((kw) => rowLower.includes(kw));

      if (sharesSpec || sharesParam) {
        const snippet = row.trim().slice(0, 120);
        const fixInfo = computeSuggestedFixReplacement({
          matchedValue: hit.raw,
          matchedUnit: hit.unit,
          oldVal: pair.oldVal,
          newVal: pair.newVal,
          matchedSnippet: snippet,
        });
        return {
          status: 'VALUE_MISMATCH',
          oldValue: pair.oldVal.raw,
          newValue: pair.newVal.raw,
          matchedValue: hit.raw,
          matchedSnippet: snippet,
          suggestedFix: fixInfo?.label || '',
          suggestedFixReplacement: fixInfo
            ? {
                from: fixInfo.from,
                to: fixInfo.to,
                specValue: fixInfo.specValue,
                unitConverted: fixInfo.unitConverted,
                parameterKeywords: pair.params,
              }
            : null,
          reason: `Cites updated revision, but still states old value ${hit.raw} (spec is now ${pair.newVal.raw}, was ${pair.oldVal.raw}).`,
        };
      }

      if (!ambiguousHit) {
        ambiguousHit = {
          status: 'AMBIGUOUS_RECHECK',
          oldValue: pair.oldVal.raw,
          newValue: pair.newVal.raw,
          matchedValue: hit.raw,
          matchedSnippet: row.trim().slice(0, 120),
          reason: `Contains old value ${hit.raw} (now ${pair.newVal.raw}) in another section — verify manually or record Not Affected with reason.`,
        };
      }
    }
  }

  // Improvement #6: Range-bound guard ("50–55 C", "50-55 C", "-40 to 55 C") -> AMBIGUOUS_RECHECK
  if (!ambiguousHit) {
    for (const pair of changedPairs) {
      for (const range of depRanges) {
        if (range.family !== pair.oldVal.family) continue;
        const matchesOldBound =
          areEquivalentValues(
            { num: range.low, unit: range.unit, raw: range.rawLow },
            { num: pair.oldVal.num, unit: pair.oldVal.unit, raw: pair.oldVal.raw }
          ) ||
          areEquivalentValues(
            { num: range.high, unit: range.unit, raw: range.rawHigh },
            { num: pair.oldVal.num, unit: pair.oldVal.unit, raw: pair.oldVal.raw }
          );
        if (!matchesOldBound) continue;

        const alreadyHasNewBound =
          areEquivalentValues(
            { num: range.low, unit: range.unit, raw: range.rawLow },
            { num: pair.newVal.num, unit: pair.newVal.unit, raw: pair.newVal.raw }
          ) ||
          areEquivalentValues(
            { num: range.high, unit: range.unit, raw: range.rawHigh },
            { num: pair.newVal.num, unit: pair.newVal.unit, raw: pair.newVal.raw }
          );
        const row = tableRowOrLine(dependentText, range.index);
        if (alreadyHasNewBound || /(?:updated|changed|was|from|replaced|migrated)/i.test(row)) {
          continue;
        }
        ambiguousHit = {
          status: 'AMBIGUOUS_RECHECK',
          oldValue: pair.oldVal.raw,
          newValue: pair.newVal.raw,
          matchedValue: range.raw,
          matchedSnippet: row.trim().slice(0, 120),
          reason: `Range "${range.raw}" includes old bound ${pair.oldVal.raw} (spec is now ${pair.newVal.raw}) — verify range bounds or record Not Affected with reason.`,
        };
        break;
      }
      if (ambiguousHit) break;
    }
  }

  return ambiguousHit || { status: 'OK' };
}


/**
 * Reduce spec text to the clauses that state a value with a unit, one per line.
 * Used to remember superseded values compactly (clause boundaries match `localClauseWindow`,
 * so parameter keywords such as "cutoff" stay attached to their value).
 */
export function extractValueClauses(text) {
  return String(text || '')
    .split(/[\n|;,]|(?<!rev)\.(?!\d)/i)
    .map((c) => c.trim())
    .filter((c) => extractValueMentions(c).length > 0 || extractNumericTokens(c).some((t) => t.unit))
    .join('\n');
}

/**
 * Did any value with a unit change between two versions of the spec?
 */
export function hasValueChange(diff) {
  return (diff?.numericChanges || []).some((c) => Boolean(c.unit));
}

/**
 * Exact-match fallback for units `checkValueMismatch` cannot convert (V, A, ms, ...):
 * the dependent still states a value the spec no longer uses. Always a manual check.
 */
export function checkExactValueCarryover({ dependentText = '', baselineText = '', currentSpecText = '' }) {
  const changes = computeNumberAwareDiff(baselineText, currentSpecText).numericChanges.filter(
    (c) => c.unit && !normalizeUnitFamily(c.unit)
  );
  if (changes.length === 0) return { status: 'OK' };
  const depTokens = extractNumericTokens(dependentText);
  for (const change of changes) {
    const hit = depTokens.find((t) => t.unit === change.unit && Number(t.num) === parseFloat(change.from));
    if (hit) {
      return {
        status: 'AMBIGUOUS_RECHECK',
        matchedSnippet: clauseWindow(dependentText, hit.index).trim().slice(0, 120),
        reason: `Contains old value ${hit.raw} (now ${change.to}) — verify manually or record Not Affected with reason.`,
      };
    }
  }
  return { status: 'OK' };
}
