/**
 * Shared plain-language status, link-source, and elapsed-time labels (zero @forge/* imports).
 * Used identically across Confluence byline, Jira issue panel, Matrix, Impact Record page,
 * Owner Jira tasks, and Rovo responses.
 * Raw internal codes stay only in CSV exports and internal logs alongside human labels.
 */

export const ENGINE_STATUSES = [
  'NEEDS_RECHECK',
  'VALUE_MISMATCH',
  'AMBIGUOUS_RECHECK',
  'UPSTREAM_CHANGED',
  'UNVERIFIED_DEP',
  'ON_HOLD',
  'VERIFIED',
  'OWNER_ACKNOWLEDGED',
  'NOT_AFFECTED',
  'SELF_REVIEW_BLOCKED',
  'STALE_CHECK',
  'NOT_CHECKED',
  'BLOCKED',
  'ALLOWED',
  'HOLD_RELEASED',
  'ACCESS_DENIED',
];

/** Defined here (not in releaseGate.js) so the two modules never import each other. */
export const BLOCKING_STATUSES = new Set([
  'NEEDS_RECHECK',
  'VALUE_MISMATCH',
  'AMBIGUOUS_RECHECK',
  'UPSTREAM_CHANGED',
  'ON_HOLD',
  'UNVERIFIED_DEP',
  'STALE_CHECK',
  'SELF_REVIEW_BLOCKED',
  'NOT_CHECKED',
]);

const STATUS_LABELS = {
  NEEDS_RECHECK: 'Cites old revision',
  VALUE_MISMATCH: 'Old value still stated',
  AMBIGUOUS_RECHECK: 'Needs manual check',
  UPSTREAM_CHANGED: 'Indirectly affected',
  UNVERIFIED_DEP: 'Link not confirmed',
  ON_HOLD: 'On Hold',
  VERIFIED: 'Verified',
  OWNER_ACKNOWLEDGED: 'Acknowledged by owner',
  NOT_AFFECTED: 'Not affected',
  SELF_REVIEW_BLOCKED: "Blocked: author can't sign off own change",
  STALE_CHECK: 'Check is out of date',
  NOT_CHECKED: 'Not checked yet',
  BLOCKED: 'Blocked',
  ALLOWED: 'Ready to release',
  HOLD_RELEASED: 'Hold released',
  ACCESS_DENIED: 'No access',
};

export function formatStatusLabel(status, { hops } = {}) {
  const key = String(status || '').trim().toUpperCase();
  if (key === 'UPSTREAM_CHANGED') {
    const n = Number(hops);
    if (Number.isFinite(n) && n > 0) {
      return `Indirectly affected (${n} ${n === 1 ? 'link' : 'links'} away)`;
    }
    return 'Indirectly affected';
  }
  return STATUS_LABELS[key] || 'Needs review';
}

const EDGE_SOURCE_LABELS = {
  'EXPLICIT (TWG)': 'Teamwork Graph',
  'REST FALLBACK': 'Page link',
  'ADF LINK': 'Jira–Confluence link',
  'JIRA LINK': 'Jira link',
};

export function formatEdgeSourceLabel(edgeSource) {
  const key = String(edgeSource || '').trim().toUpperCase();
  return EDGE_SOURCE_LABELS[key] || 'Document link';
}

export function formatElapsedShort(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 60000) {
    return `${Math.max(0.1, Number((n / 1000).toFixed(1)))} s`;
  }
  if (n < 3600000) {
    const mins = Math.floor(n / 60000);
    const secs = Math.floor((n % 60000) / 1000);
    return `${mins}m ${secs}s`;
  }
  const hrs = Math.floor(n / 3600000);
  const mins = Math.floor((n % 3600000) / 60000);
  return `${hrs}h ${mins}m`;
}

export const CLEARED_STATUSES = new Set([
  'VERIFIED',
  'NOT_AFFECTED',
  'OWNER_ACKNOWLEDGED',
]);

export const STATUS_LEGEND = `Release-blocking: ${[...BLOCKING_STATUSES]
  .map((s) => formatStatusLabel(s))
  .join(', ')}. Cleared: ${[...CLEARED_STATUSES]
  .map((s) => formatStatusLabel(s))
  .join(', ')}.`;
