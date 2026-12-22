/**
 * Shared release-gate evaluator used identically by:
 *   - Jira Workflow Validator (`jira:workflowValidator`)
 *   - Jira Project Page
 *   - Jira Issue Panel
 *   - Confluence Byline
 *   - Rovo Agent action
 *
 * Fail-closed: if a live re-read fails (`NOT_CHECKED`), blocks release with an explicit reason.
 * Zero @forge/* imports.
 */

import { BLOCKING_STATUSES, formatStatusLabel } from './labels.js';

export { BLOCKING_STATUSES };

export function evaluateReleaseGate({ issueKey = '', specMatches = [], coverage = null }) {
  if (coverage && coverage.liveReadFailed) {
    const reason = coverage.reason || 'Live dependency check could not be completed.';
    return {
      allowed: false,
      status: 'NOT_CHECKED',
      blockingItems: [
        {
          id: issueKey || 'unknown',
          specId: coverage.specId || 'CalibGraph',
          status: 'NOT_CHECKED',
          reason,
        },
      ],
      errorMessage: `CalibGraph Release Gate blocked (${issueKey || 'issue'}): ${formatStatusLabel('NOT_CHECKED')} — ${reason}`,
      coverage,
    };
  }

  const blockingItems = [];
  const summaryParts = [];
  for (const m of Array.isArray(specMatches) ? specMatches : []) {
    const status = m?.status || m?.item?.status || 'NOT_CHECKED';
    if (BLOCKING_STATUSES.has(status)) {
      blockingItems.push({
        id: m?.item?.id || m?.id || issueKey,
        specId: m?.specId || 'spec',
        currentRevision: m?.currentRevision || '',
        status,
        reason: m?.item?.reason || m?.reason || 'Requires review against latest spec revision.',
        actionLine: m?.item?.actionLine || m?.actionLine || '',
      });
      const revision = m?.currentRevision ? ` (${m.currentRevision})` : '';
      const label = formatStatusLabel(status, { hops: m?.item?.hops ?? m?.hops });
      summaryParts.push(`${m?.specId || 'spec'}${revision}: ${label}`);
    }
  }

  if (blockingItems.length > 0) {
    const summary = summaryParts.slice(0, 3).join('; ');
    return {
      allowed: false,
      status: 'BLOCKED',
      blockingItems,
      errorMessage: `CalibGraph Release Gate blocked ${issueKey || 'transition'}: ${blockingItems.length} open spec check(s) [${summary}]. Open CalibGraph Spec Check to update or record a decision with reason.`,
      coverage,
    };
  }

  return {
    allowed: true,
    status: 'ALLOWED',
    blockingItems: [],
    errorMessage: null,
    coverage,
  };
}
