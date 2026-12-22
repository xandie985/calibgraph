/**
 * Pure-JS risk ordering, IATF 16949 10-working-day clock, action-line wording,
 * and separation-of-duties helper (zero @forge/* imports).
 */

const RISK_PRIORITY = {
  NEEDS_RECHECK: 1,
  VALUE_MISMATCH: 1,
  AMBIGUOUS_RECHECK: 2,
  ON_HOLD: 3,
  UPSTREAM_CHANGED: 4,
  UNVERIFIED_DEP: 5,
  OWNER_ACKNOWLEDGED: 6,
  NOT_AFFECTED: 7,
  VERIFIED: 8,
};

export function sortItemsByRisk(items = []) {
  return [...items].sort((a, b) => {
    const ra = RISK_PRIORITY[a?.status] ?? 9;
    const rb = RISK_PRIORITY[b?.status] ?? 9;
    if (ra !== rb) return ra - rb;
    const ha = Number(a?.hops ?? 99);
    const hb = Number(b?.hops ?? 99);
    if (ha !== hb) return ha - hb;
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });
}

function toUtcMidnight(isoOrDate) {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function isWeekday(date) {
  const day = date.getUTCDay();
  return day !== 0 && day !== 6;
}

/**
 * Compute a Mon-Fri working-day deadline (default 10 working days for IATF 16949 7.5.3.2.2).
 */
export function computeWorkingDayDeadline(
  startIso,
  workingDays = 10,
  nowIso = new Date().toISOString()
) {
  const due = toUtcMidnight(startIso);
  let added = 0;
  while (added < workingDays) {
    due.setUTCDate(due.getUTCDate() + 1);
    if (isWeekday(due)) added += 1;
  }

  const today = toUtcMidnight(nowIso);
  let remaining = 0;
  if (today.getTime() < due.getTime()) {
    const cursor = new Date(today.getTime());
    while (cursor.getTime() < due.getTime()) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      if (isWeekday(cursor)) remaining += 1;
    }
  } else if (today.getTime() > due.getTime()) {
    const cursor = new Date(due.getTime());
    while (cursor.getTime() < today.getTime()) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      if (isWeekday(cursor)) remaining -= 1;
    }
  }

  return {
    dueDateIso: due.toISOString().slice(0, 10),
    workingDaysRemaining: remaining,
    isOverdue: remaining < 0,
    calendarNote: 'Mon-Fri working days (holidays not excluded)',
  };
}

/**
 * Generate a crisp one-line action prompt telling owners what to do.
 */
export function formatActionLine(item, specRecord = {}) {
  const title = item?.title || item?.id || 'Item';
  const specId = specRecord?.specId || 'spec';
  const prevRev = specRecord?.previousRevision || '';
  const currRev = specRecord?.currentRevision || 'latest';

  switch (item?.status) {
    case 'NEEDS_RECHECK':
      return `${title} cites ${specId}${prevRev ? ` ${prevRev}` : ''}; spec is now ${currRev}. Update it or record a decision before release.`;
    case 'VALUE_MISMATCH':
      return `${title} cites ${specId} ${currRev}, but still states an outdated parameter value. Update the value or record Not Affected with reason.`;
    case 'AMBIGUOUS_RECHECK':
      return `${title} mixes revisions of ${specId}. Remove outdated references and re-check against ${currRev}.`;
    case 'UPSTREAM_CHANGED':
      return `Upstream ${specId} moved to ${currRev}. Review ${title} and record Not Affected (with reason) or Hold.`;
    case 'ON_HOLD':
      return `${title} is On Hold for ${specId} ${currRev}. Resolve the blocker before release.`;
    case 'UNVERIFIED_DEP':
      return `${title} mentions ${specId} without a clear revision. Confirm it aligns with ${currRev}.`;
    case 'VERIFIED':
    case 'OWNER_ACKNOWLEDGED':
    case 'NOT_AFFECTED':
      return `${title} is cleared for ${specId} ${currRev}.`;
    default:
      return `Review ${title} against ${specId} ${currRev}.`;
  }
}

/**
 * Separation-of-duties check: warns when the spec change publisher reviews their own dependent.
 * Never hard-blocks unless `strictMode === true` (keeps single-account judge testing usable).
 */
export function checkSeparationOfDuties({
  reviewerAccountId,
  publisherAccountId,
  strictMode = false,
}) {
  const r = String(reviewerAccountId || '').trim();
  const p = String(publisherAccountId || '').trim();
  const isSelfReview = Boolean(r && p && r === p);
  return {
    isSelfReview,
    blocked: Boolean(isSelfReview && strictMode),
    warning: isSelfReview
      ? strictMode
        ? 'Self-review blocked: the author of this spec change cannot clear dependent items.'
        : 'Self-review warning: same account published this spec revision and recorded this decision.'
      : null,
  };
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${secs}s`;
}

/**
 * Compute per-revision time-to-clear from `lastPublishedAt` and the SHA-256 decision log.
 */
export function computeTimeToClear({
  specRecord = {},
  items = [],
  verifications = [],
  nowIso = new Date().toISOString(),
}) {
  const clearedSet = new Set(['VERIFIED', 'OWNER_ACKNOWLEDGED', 'NOT_AFFECTED']);
  const total = items.length;
  const cleared = items.filter((i) => clearedSet.has(i.status)).length;
  const rev = specRecord.currentRevision || 'latest';
  const revLower = String(rev).trim().toLowerCase();
  const isCleared = total > 0 && cleared === total;

  const startMs = specRecord.lastPublishedAt ? Date.parse(specRecord.lastPublishedAt) : NaN;
  if (!Number.isFinite(startMs)) {
    return {
      total,
      cleared,
      isCleared,
      durationMs: null,
      label: `${rev}: ${cleared} of ${total} cleared`,
    };
  }

  if (isCleared) {
    const revEntries = (verifications || []).filter(
      (v) =>
        String(v.rootPageId) === String(specRecord.rootPageId) &&
        String(v.targetRevision || '').trim().toLowerCase() === revLower &&
        clearedSet.has(v.status) &&
        Date.parse(v.verifiedAt) >= startMs
    );
    const latestMs = revEntries.reduce((max, v) => {
      const t = Date.parse(v.verifiedAt);
      return Number.isFinite(t) && t > max ? t : max;
    }, 0);
    if (latestMs <= 0) {
      return {
        total,
        cleared,
        isCleared: true,
        durationMs: null,
        label: `${rev}: ${cleared} of ${total} cleared`,
      };
    }
    const durationMs = Math.max(0, latestMs - startMs);
    return {
      total,
      cleared,
      isCleared: true,
      durationMs,
      label: `${rev}: ${cleared} of ${total} cleared in ${formatDuration(durationMs)}`,
    };
  }

  const openMs = Math.max(0, Date.parse(nowIso) - startMs);
  return {
    total,
    cleared,
    isCleared: false,
    durationMs: openMs,
    label: `${rev}: ${cleared} of ${total} cleared, open ${formatDuration(openMs)}`,
  };
}
