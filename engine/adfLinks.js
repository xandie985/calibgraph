/**
 * Pure-JS Atlassian Document Format (ADF) text/link extractor and
 * reverse-adjacency graph builder (zero @forge/* imports).
 */

/**
 * Recursively flatten a Confluence/Jira ADF JSON document into readable plain text.
 */
const ADF_BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'listItem',
  'taskItem',
  'decisionItem',
  'tableRow',
  'codeBlock',
  'blockquote',
  'panel',
]);

const ADF_CONTAINER_BLOCK_TYPES = new Set([
  'bulletList',
  'orderedList',
  'taskList',
  'decisionList',
  'table',
]);

/**
 * Recursively flatten a Confluence/Jira ADF JSON document into readable text,
 * preserving newline boundaries between blocks (paragraphs, list items, table rows)
 * so line/block-level matching never flattens an entire page into one line.
 */
export function extractAdfText(adfNode) {
  if (!adfNode) return '';
  if (typeof adfNode === 'string') return adfNode;
  if (typeof adfNode !== 'object') return '';

  const parts = [];

  if (typeof adfNode.text === 'string') {
    parts.push(adfNode.text);
  }
  if (adfNode.type === 'inlineCard' || adfNode.type === 'blockCard' || adfNode.type === 'embedCard') {
    if (adfNode.attrs?.url) parts.push(String(adfNode.attrs.url));
  }

  let hasBlockChild = false;
  if (Array.isArray(adfNode.content)) {
    for (const child of adfNode.content) {
      if (
        child &&
        typeof child === 'object' &&
        (ADF_BLOCK_TYPES.has(child.type) || ADF_CONTAINER_BLOCK_TYPES.has(child.type))
      ) {
        hasBlockChild = true;
      }
      const childText = extractAdfText(child);
      if (childText) parts.push(childText);
    }
  }

  if (hasBlockChild) {
    return parts
      .join('\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }
  return parts.join(' ').replace(/[ \t]+/g, ' ').trim();
}

/**
 * Extract outgoing Confluence page IDs (/pages/123) and Jira issue keys (/browse/ABC-12)
 * from any ADF document (inlineCard, blockCard, embedCard, link marks).
 */
export function extractAdfLinks(adfNode, out = { pageIds: new Set(), issueKeys: new Set() }) {
  if (!adfNode || typeof adfNode !== 'object') {
    return {
      pageIds: [...(out.pageIds || [])],
      issueKeys: [...(out.issueKeys || [])],
    };
  }

  const candidateUrls = [];
  if (adfNode.attrs?.url) candidateUrls.push(String(adfNode.attrs.url));
  if (adfNode.attrs?.href) candidateUrls.push(String(adfNode.attrs.href));
  if (Array.isArray(adfNode.marks)) {
    for (const mark of adfNode.marks) {
      if (mark?.attrs?.href) candidateUrls.push(String(mark.attrs.href));
    }
  }

  for (const url of candidateUrls) {
    const pageMatch = url.match(/\/pages\/(\d+)/);
    if (pageMatch) out.pageIds.add(pageMatch[1]);
    const issueMatch = url.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/);
    if (issueMatch) out.issueKeys.add(issueMatch[1]);
  }

  if (Array.isArray(adfNode.content)) {
    for (const child of adfNode.content) {
      extractAdfLinks(child, out);
    }
  }

  return {
    pageIds: [...out.pageIds],
    issueKeys: [...out.issueKeys],
  };
}

/**
 * Build a reverse-link adjacency map:
 *   upstreamId -> Array<{ fromId: string, edgeSource: string, relation: string }>
 *
 * Why reverse? In engineering doc trees, downstream docs link UPWARD to upstream specs
 * (e.g., HIL Test Plan -> BMS-402 Spec, Calibration SOP -> HIL Test Plan).
 * Each node supplies `outgoingLinks`: Array<{ targetId, edgeSource?, relation? }>.
 */
export function parseSuggestedFixReplacement(suggestedFix) {
  const m = String(suggestedFix || '').match(/^Replace "([^"]+)"(?:\s*\([^)]*\))?\s+with "([^"]+)"/);
  if (!m) return null;
  return { from: m[1], to: m[2] };
}

function escapeRegexLiteral(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Collect ordered text nodes within a single ADF block and compute their joined text
 * with exact character offsets (so values split across formatting nodes like `**55** C`
 * are still detected as a single occurrence).
 */
function collectBlockTextSpans(blockNode) {
  const spans = [];
  let joined = '';

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (typeof node.text === 'string') {
      const start = joined.length;
      joined += node.text;
      spans.push({ node, start, end: joined.length });
      return;
    }
    if (node.type === 'hardBreak') {
      joined += ' ';
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        if (child && typeof child === 'object' && ADF_BLOCK_TYPES.has(child.type) && joined.length > 0 && !joined.endsWith(' ')) {
          joined += ' ';
        }
        walk(child);
      }
    }
  }

  walk(blockNode);
  return { joined, spans };
}

/**
 * Safely replace a single exact value occurrence inside a Confluence ADF document.
 * - Counts matches on joined block text (so `**55** C` is detected and never silently skipped).
 * - Refuses if the target match spans multiple formatted text nodes.
 * - When `specId` or `parameterKeywords` are supplied, requires the containing block
 *   (paragraph, list item, or table row) to name the spec ID or changed parameter.
 * - Refuses when 0 or >1 ambiguous matches exist.
 */
export function replaceExactAdfText(
  adfDoc,
  fromText,
  toText,
  { contextSnippet = '', specId = '', parameterKeywords = [], requireContextBinding = false } = {}
) {
  const from = String(fromText || '');
  const to = String(toText || '');
  if (!adfDoc || typeof adfDoc !== 'object') {
    return { ok: false, reason: 'Page content is not available in Confluence ADF format.' };
  }
  if (!from || !to || from === to) {
    return { ok: false, reason: 'No valid replacement text was found.' };
  }

  const cloned = JSON.parse(JSON.stringify(adfDoc));
  // Match any whitespace (including non-breaking spaces `\u00A0`) between tokens (e.g. `55&nbsp;C`).
  const flexibleFrom = from
    .trim()
    .split(/[\s\u00A0]+/)
    .map(escapeRegexLiteral)
    .join('[\\s\\u00A0]+');
  const pattern = new RegExp(`(?<![\\w.-])${flexibleFrom}(?![A-Za-z0-9_])`, 'g');
  const unitBlockTypes = new Set([
    'paragraph',
    'heading',
    'listItem',
    'taskItem',
    'decisionItem',
    'tableRow',
    'blockquote',
    'panel',
    'codeBlock',
  ]);
  const matches = [];

  function findBlocks(node, insideBlock = false) {
    if (!node || typeof node !== 'object') return;
    const isTableRow = node.type === 'tableRow';
    const isUnitBlock = !insideBlock && unitBlockTypes.has(node.type);

    if (isTableRow || (isUnitBlock && !containsTableRow(node))) {
      const { joined, spans } = collectBlockTextSpans(node);
      pattern.lastIndex = 0;
      let m;
      while ((m = pattern.exec(joined)) !== null) {
        const matchStart = m.index;
        const matchEnd = m.index + m[0].length;
        const touchingSpans = spans.filter((s) => s.end > matchStart && s.start < matchEnd);
        const singleNode = touchingSpans.length === 1;
        matches.push({
          blockText: joined.replace(/[ \t]+/g, ' ').trim(),
          rawBlockText: joined,
          matchStart,
          matchEnd,
          singleNode,
          span: singleNode ? touchingSpans[0] : null,
        });
      }
      if (isTableRow) return;
      return;
    }

    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        findBlocks(child, false);
      }
    }
  }

  function containsTableRow(node) {
    if (!node || typeof node !== 'object' || !Array.isArray(node.content)) return false;
    return node.content.some((c) => c?.type === 'tableRow' || containsTableRow(c));
  }

  findBlocks(cloned, false);

  if (matches.length === 0) {
    return {
      ok: false,
      reason: `Could not find "${from}" in the page text (it may already have been updated).`,
    };
  }

  let selected = matches;
  const snippetNorm = String(contextSnippet || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (matches.length > 1 && snippetNorm) {
    const snippetTokens = snippetNorm
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4);
    const narrowed = matches.filter((m) => {
      const b = String(m.blockText || '').toLowerCase();
      if (!b) return false;
      if (b.includes(snippetNorm) || snippetNorm.includes(b)) return true;
      const overlap = snippetTokens.filter((t) => b.includes(t)).length;
      return overlap >= Math.min(2, snippetTokens.length) && overlap > 0;
    });
    if (narrowed.length > 0) {
      selected = narrowed;
    }
  }

  if (selected.length !== 1) {
    return {
      ok: false,
      reason: `Found ${selected.length} matching occurrences of "${from}" on this page — please edit manually to avoid changing the wrong value.`,
    };
  }

  const target = selected[0];

  // Item 1: Require the containing block itself to name the spec ID or changed parameter
  const specUpper = String(specId || '').trim().toUpperCase();
  const params = Array.isArray(parameterKeywords)
    ? parameterKeywords.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
    : [];
  if (requireContextBinding || specUpper || params.length > 0) {
    const blockUpper = target.blockText.toUpperCase();
    const blockLower = target.blockText.toLowerCase();
    const hasSpec = Boolean(specUpper && blockUpper.includes(specUpper));
    const hasParam = params.some((kw) => blockLower.includes(kw));
    if (!hasSpec && !hasParam) {
      return {
        ok: false,
        reason: `The line containing "${from}" does not name ${specId || 'the spec'} or the changed parameter — please edit manually to avoid changing an unrelated value.`,
      };
    }
  }

  // Item 2: Never silently skip a formatting-split value (`**55** C`)
  if (!target.singleNode || !target.span) {
    return {
      ok: false,
      reason: `"${from}" spans multiple formatting styles on this page — please edit manually.`,
    };
  }

  const localStart = target.matchStart - target.span.start;
  const localEnd = target.matchEnd - target.span.start;
  target.span.node.text =
    target.span.node.text.slice(0, localStart) +
    to +
    target.span.node.text.slice(localEnd);

  const afterText = (
    target.rawBlockText.slice(0, target.matchStart) +
    to +
    target.rawBlockText.slice(target.matchEnd)
  )
    .replace(/[ \t]+/g, ' ')
    .trim();

  return {
    ok: true,
    adfDoc: cloned,
    replacedFrom: from,
    replacedTo: to,
    beforeText: target.blockText,
    afterText,
  };
}

export function buildReverseAdjacency(nodes = []) {
  const reverseAdj = new Map();
  const seenEdge = new Set();

  for (const node of nodes) {
    if (!node || !node.id) continue;
    if (!reverseAdj.has(node.id)) reverseAdj.set(node.id, []);

    const outgoing = Array.isArray(node.outgoingLinks) ? node.outgoingLinks : [];
    for (const link of outgoing) {
      const targetId = typeof link === 'string' ? link : link?.targetId;
      if (!targetId || targetId === node.id) continue;

      const edgeSource =
        (typeof link === 'object' && link?.edgeSource) ||
        (node.kind === 'confluence_page' ? 'ADF LINK' : 'JIRA LINK');
      const relation = (typeof link === 'object' && link?.relation) || 'references';

      const dedupKey = `${targetId}<-${node.id}`;
      if (seenEdge.has(dedupKey)) continue;
      seenEdge.add(dedupKey);

      if (!reverseAdj.has(targetId)) reverseAdj.set(targetId, []);
      reverseAdj.get(targetId).push({
        fromId: node.id,
        edgeSource,
        relation,
      });
    }
  }

  return reverseAdj;
}
