import assert from 'node:assert/strict';
import { extractLeads } from '../src/claude-campaigns.js';
import { lastWeek, isReportTime, rangeLabel, buildReport, reportEmail, runReport, reportApi } from '../src/report.js';

const T = Date.parse;
// weeks are New York weeks, in winter and across the clock change
const now = T('2026-12-28T12:00:00Z');
const w = lastWeek(now);
assert.deepEqual([w.start, w.end], ['2026-12-21', '2026-12-27']);
assert.equal(w.from, T('2026-12-21T05:00:00Z'));
assert.equal(w.to, T('2026-12-28T05:00:00Z'));
assert.equal(lastWeek(T('2026-12-28T04:30:00Z')).start, '2026-12-14', 'still Sunday night in New York');
const dst = lastWeek(T('2027-03-15T12:00:00Z')); // clocks change on 14 March 2027
assert.equal(dst.to - dst.from, (7 * 24 - 1) * 3600000);
// exactly one of the two Monday crons runs, all year round
for (const d of ['2026-12-28', '2027-07-05']) assert.equal(['11', '12'].filter((h) => isReportTime(T(`${d}T${h}:00:00Z`))).length, 1, d);
assert.equal(isReportTime(T('2026-12-27T12:00:00Z')), false, 'never on Sunday');
assert.equal(rangeLabel('2026-12-28', '2027-01-03'), 'Dec 28, 2026–Jan 3, 2027');
assert.equal(rangeLabel('2026-12-21', '2026-12-27'), 'Dec 21–27, 2026');

const def = { fields: [{ key: '1002', name: 'Origin', dropdownSettings: { items: [{ key: '1', name: 'CC01' }, { key: '2', name: 'CC08' }, { key: '3', name: 'Botdog' }] } }] };
const at = (d) => T(`2026-12-${d}T15:00:00Z`);
const box = (key, name, stageKey, origin, x = {}) => ({ boxKey: key, name, stageKey, fields: origin ? { 1002: origin } : {}, creationTimestamp: x.c, lastEmailReceivedTimestamp: x.i, lastEmailSentTimestamp: x.o, lastStageChangeTimestamp: x.s, notes: x.n });
const boxes = [
  box('a', 'Acme', '5001', '1', { c: at(22), o: at(22) }),
  box('b', 'Bolt <b>', '5003', '1', { c: at(15), o: at(16), i: at(23), s: at(23) }), // replied and booked this week
  box('c', 'Crane', '5001', '1', { c: at(16), o: at(23), i: at(24) }), // email back, to check
  box('d', 'Dune', '5003', '1', { c: at(15), i: at(16), s: at(17) }), // booked the week before
  box('e', 'Echo', '5001', null, { c: at(22), o: at(22), n: '<p>CC12 — FDA. A company with a CC01 box is skipped</p>' }),
  box('f', 'Finn', '5001', null, { c: at(22), n: 'Met through CC01' }), // code not at the start: not a campaign lead
  box('g', 'Old', '5001', '2', { c: T('2026-10-01T00:00:00Z') }),
  box('h', 'Bot', '5001', '3', { c: at(22), n: 'CC01' }), // Origin wins over notes
];
const rows = extractLeads({ campaigns: { def, boxes } });
assert.deepEqual(rows.map((r) => r.key + r.code), ['aCC01', 'bCC01', 'cCC01', 'dCC01', 'eCC12', 'gCC08']);

const r = buildReport({ rows, now, due: 3 });
const cc01 = r.campaigns.find((c) => c.code === 'CC01'), cc12 = r.campaigns.find((c) => c.code === 'CC12');
assert.deepEqual([cc01.new, cc01.new_before, cc01.target, cc01.emailed, cc01.replies, cc01.calls, cc01.to_check], [1, 3, 70, 2, 1, 1, 1]);
assert.deepEqual([cc12.label, cc12.new], ['FDA Registration (CC12)', 1]);
assert.deepEqual(r.quiet, ['E2 Snov Sequence (CC08)']);
assert.equal(r.totals.target, 140, 'quiet campaigns carry no target');
assert.deepEqual(r.leads.map((l) => l.name + ':' + l.kind), ['Bolt <b>:call', 'Crane:check'], 'one line per company');
assert.equal(buildReport({ rows: rows.map((x) => ({ ...x, stage_at: 0 })), now }).totals.calls, null, 'unknown is not zero');

const m = reportEmail(r, 'https://sales.gershon.ai');
assert.equal(m.subject, 'Sales by Gershon.AI Weekly Report — Dec 21–27, 2026 · 2 new companies · 1 reply · 1 call booked');
assert.ok(m.html.includes('Bolt &lt;b&gt;') && !m.html.includes('Bolt <b>'));
for (const s of [m.html, m.text]) assert.equal(s.replace(/\([A-Z]+\d+\)/g, '').match(/\b(CC|H)\d{2}\b/), null, 'never a bare campaign code');

// Worker side: stored once, sent once, and still stored when no Resend key exists
function fakeEnv(extra) {
  const store = new Map();
  const DB = { prepare: (sql) => { let a = []; const q = {
    bind: (...x) => { a = x; return q; },
    first: async () => (store.has(a[0]) ? { v: store.get(a[0]) } : null),
    all: async () => ({ results: [...store.keys()].filter((k) => k.startsWith('report:')).sort().reverse().map((k) => ({ k })) }),
    run: async () => { store.set(a[0], a[1]); },
  }; return q; } };
  return { store, DB, STREAK_API_KEY: 'x', CAMPAIGNS_PIPELINE_KEY: 'C', APP_URL: 'https://sales.gershon.ai', DIGEST_TO: 't', DIGEST_FROM: 'f', ...extra };
}
const streak = async (env, path) => (path.endsWith('/boxes') ? boxes : def);
const env = fakeEnv();
await runReport(env, { streak, due: 3, now });
assert.equal(JSON.parse(env.store.get('report:2026-12-21')).emailed_at, null);
assert.equal((await reportApi(new URL('https://x/api/report?week=2026-12-21'), env, streak, async () => 0)).email, undefined);
let sent = [];
env.RESEND_API_KEY = 'k';
const fetchFn = async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true }; };
await runReport(env, { streak, now, fetchFn });
await runReport(env, { streak, now, fetchFn });
assert.equal(sent.length, 1, 'sent once');
assert.ok(sent[0].subject && sent[0].html && sent[0].text);
const down = fakeEnv();
await assert.rejects(runReport(down, { streak: async () => { throw new Error('down'); }, now }), /could not be read/);
assert.equal(down.store.has('report:2026-12-21'), false, 'no report of zeros');
console.log('report.test: ok');
