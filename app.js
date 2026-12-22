// The rules in ./engine are unmodified files from the submitted app. Everything else here is only display.
import { traceSpecRipple, verifyLiveItem, applyRevisionBoundDecisions } from './engine/rippleGraph.js';
import { buildReverseAdjacency } from './engine/adfLinks.js';
import { evaluateReleaseGate } from './engine/releaseGate.js';
import { formatStatusLabel, CLEARED_STATUSES } from './engine/labels.js';

const $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };

const SPEC = { rootPageId: 'spec', specId: 'BMS-402', previousRevision: 'Rev B', currentRevision: 'Rev C' };
const specText = (rev, limit) => `BMS-402 ${rev} sets the battery pack thermal cutoff limit at ${limit} C for high-voltage charging validation.`;
const OLD_SPEC = specText('Rev B', 55);

// at: [grid column, grid row] on wide screens
const PAGES = [
  { id: 'spec', type: 'Confluence spec', title: 'BMS-402 Battery Thermal Cutoff', text: specText('Rev C', 52), at: [1, 1], hop: 0 },
  { id: 'plan', type: 'Confluence page', title: 'Bench Test Plan', to: 'spec', at: [2, 1], hop: 1,
    text: 'Runs thermal soak cycles against BMS-402 Rev B (55 C cutoff).' },
  { id: 'proc', type: 'Confluence page', title: 'Pack Assembly Procedure', to: 'plan', at: [3, 1], hop: 2,
    text: 'Checks the sensor harness before shipment. Stop the thermal soak test when any cell reaches 55 C.' },
  { id: 'bull', type: 'Confluence page', title: 'Field Service Bulletin', to: 'proc', at: [4, 1], hop: 3,
    text: 'Covers the last two revisions of the assembly procedure. Uses CAN-17 Rev C timing frames.' },
  { id: 'PACK-101', type: 'Jira task PACK-101', title: 'Release Sign-Off', to: 'plan', at: [3, 2], hop: 2,
    text: 'Release check against BMS-402 Rev B before the pilot build.' },
  { id: 'PACK-102', type: 'Jira task PACK-102', title: 'Line Readiness Check', to: 'PACK-101', at: [4, 2], hop: 3,
    text: 'Confirm that the test rig and the technicians are ready.' },
];
const isJira = (p) => p.id.startsWith('PACK');

let texts, decisions, mode, picked, items, gateFor;
const page = (id) => PAGES.find((p) => p.id === id);

function runRules() {
  const nodes = PAGES.map((p) => ({
    id: p.id, title: p.title, text: texts[p.id], kind: isJira(p) ? 'jira_issue' : 'confluence_page',
    outgoingLinks: p.to ? [{ targetId: p.to }] : [],
  }));
  const trace = traceSpecRipple({
    rootId: 'spec', specId: SPEC.specId, previousRevision: SPEC.previousRevision, targetRevision: SPEC.currentRevision,
    baselineText: OLD_SPEC, currentSpecText: texts.spec,
    nodesById: new Map(nodes.map((n) => [n.id, n])), reverseAdj: buildReverseAdjacency(nodes),
  });
  items = new Map(applyRevisionBoundDecisions(trace, SPEC, decisions).items.map((i) => [i.id, i]));
}

const found = (p) => /bms-402/i.test(`${p.title}\n${texts[p.id]}`);
const tone = (s) => (CLEARED_STATUSES.has(s) ? 'ok' : s === 'UPSTREAM_CHANGED' || s === 'UNVERIFIED_DEP' ? 'warm' : 'hot');

function chipFor(p, full) {
  if (p.id === 'spec') return ['Changed to Rev C', 'hit'];
  if (mode === 'search') return found(p) ? ['In the results', 'hit'] : ['Not in the results', ''];
  const item = items.get(p.id);
  return item ? [formatStatusLabel(item.status, full ? { hops: item.hops } : {}), tone(item.status)] : ['Not reached', ''];
}

const cards = PAGES.map((p) => {
  const el = make('button', { type: 'button', className: 'card' }, make('small', { textContent: p.type }), make('b', { textContent: p.title }), make('span', { className: 'chip' }));
  el.style.setProperty('--h', p.hop);
  el.onclick = () => { picked = p.id; gateFor = null; render(); };
  $('board').append(el);
  return el;
});

function wires() {
  const board = $('board').getBoundingClientRect(), wide = matchMedia('(min-width:901px)').matches, back = mode === 'trace';
  const box = (id) => { const r = cards[PAGES.findIndex((p) => p.id === id)].getBoundingClientRect(); const x = r.left - board.left - 2, y = r.top - board.top - 2; return { l: x, t: y, r: x + r.width, b: y + r.height, my: y + r.height / 2, mx: x + r.width / 2 }; };
  $('wires').replaceChildren(...PAGES.filter((p) => p.to).flatMap((p) => {
    const a = box(p.to), c = box(p.id), level = Math.abs(a.my - c.my) < 40;
    const sx = wide ? (level ? a.r : a.mx) : a.l + 9, sy = wide && level ? a.my : a.b;
    const line = `M${sx} ${sy}V${c.my}H${c.l}`;
    const tip = back ? `M${c.l - 10} ${c.my - 7}l9 7-9 7` : wide && level ? `M${sx + 10} ${sy - 7}l-9 7 9 7` : `M${sx - 7} ${sy + 10}l7-9 7 9`;
    return [line, tip].map((d) => { const el = document.createElementNS('http://www.w3.org/2000/svg', 'path'); el.setAttribute('d', d); el.setAttribute('pathLength', 1); el.style.setProperty('--h', p.hop); return el; });
  }));
  $('wires').classList.toggle('on', back);
}

function why(p, item) {
  if (p.id === 'spec') return 'This is the page that changed. Everything else on the board depends on it, directly or through another page.';
  if (mode === 'search') return found(p) ? 'It names BMS-402, so search finds it.' : 'It never names BMS-402, so search can’t find it. Now follow the links.';
  return {
    NEEDS_RECHECK: 'It still names Rev B. The current revision is Rev C.',
    VALUE_MISMATCH: 'It names Rev C, but the old 55 °C limit is still there. The label was updated and the number was not.',
    AMBIGUOUS_RECHECK: 'It isn’t clear which revision or value applies, so a person has to read it.',
    UPSTREAM_CHANGED: 'It depends on the spec but doesn’t name it. Editing the text can’t clear it. Its owner has to check it.',
    UNVERIFIED_DEP: 'It names the spec, but not which revision it follows.',
    VERIFIED: 'It names Rev C and the old limit is gone.',
    OWNER_ACKNOWLEDGED: 'Its owner checked it for Rev C. A new revision would open it again.',
  }[item?.status] || '';
}

const quick = (box, list) => $(box).replaceChildren(...list.map(([label, run]) => make('button', { type: 'button', textContent: label, onclick: run })));
const setText = (id, value) => { texts[id] = value; gateFor = null; render(); };

function render({ keepText = false, animate = false } = {}) {
  runRules();
  $('mSearch').setAttribute('aria-pressed', mode === 'search');
  $('mTrace').setAttribute('aria-pressed', mode === 'trace');
  PAGES.forEach((p, i) => {
    const [label, cls] = chipFor(p), chip = cards[i].querySelector('.chip');
    chip.textContent = label;
    chip.className = `chip ${cls}`;
    if (animate) { void chip.offsetWidth; chip.classList.add('pop'); }
    cards[i].classList.toggle('miss', mode === 'search' && p.id !== 'spec' && !found(p));
    cards[i].setAttribute('aria-pressed', p.id === picked);
  });
  const deps = PAGES.slice(1), hits = deps.filter(found).length, open = [...items.values()].filter((i) => !CLEARED_STATUSES.has(i.status)).length;
  $('tally').textContent = mode === 'search' ? `Search finds ${hits} of the ${deps.length} items that depend on this spec.`
    : `All ${items.size} linked items found. ${open ? `${open} still to check.` : 'Every one is checked.'}`;

  const p = page(picked), item = items.get(p.id), traced = mode === 'trace' && item;
  $('dTitle').textContent = p.title;
  $('dMeta').textContent = p.to ? `${p.type}. Links to ${page(p.to).title}.` : p.type;
  if (!keepText) $('dText').value = texts[p.id];
  $('dText').readOnly = p.id === 'spec';
  document.querySelector('label[for=dText]').textContent = p.id === 'spec' ? 'Text on this page' : 'Text on this page. You can edit it.';
  const [label, cls] = chipFor(p, true);
  $('dStatus').textContent = label; $('dStatus').className = `chip ${cls}`;
  $('dWhy').textContent = why(p, item);
  $('dPath').textContent = traced ? `Path: ${item.hopLabels.join(' → ')}` : '';

  const t = texts[p.id], edits = [];
  if (p.id !== 'spec') {
    if (/Rev B/.test(t)) edits.push(['Change Rev B to Rev C', () => setText(p.id, t.replace(/Rev B/g, 'Rev C'))]);
    if (/55 C/.test(t)) edits.push(['Change 55 C to 52 C', () => setText(p.id, t.replace(/55 C/g, '52 C'))]);
  }
  quick('dQuick', edits);

  const acts = [];
  if (mode === 'search' && p.id !== 'spec' && !found(p)) acts.push(['Follow the links', () => setMode('trace')]);
  if (traced && item.status === 'UPSTREAM_CHANGED') acts.push(['Record that its owner checked it', () => {
    const d = verifyLiveItem({ node: { id: p.id, title: p.title, text: t }, specId: SPEC.specId, previousRevision: 'Rev B', targetRevision: 'Rev C', baselineText: OLD_SPEC, currentSpecText: texts.spec, ownerAcknowledged: true, verifiedByAccountId: 'demo-visitor', verifiedByName: 'You' });
    decisions.push({ ...d, rootPageId: 'spec', itemId: p.id, targetRevision: 'Rev C' });
    gateFor = null; render();
  }]);
  if (traced && isJira(p)) acts.push(['Try to release', () => { gateFor = p.id; render(); }]);
  quick('dAct', acts);
  if (gateFor === p.id && traced) {
    const gate = evaluateReleaseGate({ issueKey: p.id, specMatches: [{ specId: SPEC.specId, currentRevision: 'Rev C', item, status: item.status }] });
    $('dAct').append(make('strong', { textContent: gate.allowed ? `Released. ${p.id} has no open checks.` : `Release blocked. ${p.id} still has an open check.` }));
  }
  wires();
}

function setMode(next) { mode = next; gateFor = null; render({ animate: true }); }
function restart() { texts = Object.fromEntries(PAGES.map((p) => [p.id, p.text])); decisions = []; picked = 'proc'; gateFor = null; mode = 'search'; render(); }

const place = () => { const wide = matchMedia('(min-width:901px)').matches; PAGES.forEach((p, i) => { cards[i].style.gridColumn = wide ? p.at[0] : ''; cards[i].style.gridRow = wide ? p.at[1] : ''; }); };
$('mSearch').onclick = () => setMode('search');
$('mTrace').onclick = () => setMode('trace');
$('reset').onclick = restart;
$('dText').oninput = (e) => { texts[picked] = e.target.value; gateFor = null; render({ keepText: true }); };
place(); restart();
new ResizeObserver(() => { place(); wires(); }).observe($('board'));

// "Try to fool it"
function own() {
  if (!$('own').value.trim()) { $('ownS').textContent = ''; $('ownW').textContent = 'Type a sentence that mentions BMS-402.'; return; }
  const r = verifyLiveItem({ node: { id: 'own', title: '', text: $('own').value }, specId: 'BMS-402', previousRevision: 'Rev B', targetRevision: 'Rev C' });
  $('ownS').textContent = formatStatusLabel(r.status); $('ownS').className = `chip ${tone(r.status)}`;
  $('ownW').textContent = {
    VERIFIED: 'It reads this as following Rev C of the spec.', NEEDS_RECHECK: 'It reads this as following the old Rev B.',
    AMBIGUOUS_RECHECK: 'It sees both revisions and asks a person.', UNVERIFIED_DEP: 'It names the spec, but no revision that clearly belongs to it.',
    UPSTREAM_CHANGED: 'It doesn’t name the spec, so only a person can clear it.',
  }[r.status] || '';
}
$('own').oninput = own; own();

// Results
const rows = (id, total, list) => $(id).append(...list.map(([name, n, us]) => {
  const dots = make('div', {}, ...Array.from({ length: total }, (_, i) => make('i', { className: i < n ? 'y' : '' })));
  dots.style.setProperty('--n', total); dots.setAttribute('aria-hidden', 'true');
  return make('div', { className: `row${us ? ' us' : ''}` }, make('p', { textContent: name }), dots, make('b', { textContent: `${n} of ${total}` }));
}));
rows('dots12', 12, [['CalibGraph', 12, true], ['Keyword search', 4], ['Direct links only', 3]]);
rows('dots3', 3, [['CalibGraph', 2, true], ['Keyword search', 1], ['Direct links only', 1]]);

$('play').onclick = () => {
  const f = make('iframe', { src: 'https://www.youtube-nocookie.com/embed/Os4taudDGyg?autoplay=1&rel=0', title: 'CalibGraph demo video', allow: 'autoplay; encrypted-media; picture-in-picture', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' });
  $('play').replaceWith(f); f.focus();
};
