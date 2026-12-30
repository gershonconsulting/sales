import assert from 'node:assert/strict';
import { extractLeads } from '../src/claude-campaigns.js';
import { reachedCompanies } from '../src/harvey.js';
import { lastWeek, isReportTime, rangeLabel, addHarvey, buildReport, reportEmail, runReport, reportApi } from '../src/report.js';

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
assert.equal(m.subject, 'Sales by Gershon.AI - Gershon Consulting - Weekly report Dec 21–27, 2026 - 2 new companies · 1 reply · 1 call booked');
assert.ok(m.html.includes('Bolt &lt;b&gt;') && !m.html.includes('Bolt <b>'));
for (const s of [m.html, m.text]) assert.equal(s.replace(/\([A-Z]+\d+\)/g, '').match(/\b(CC|H)\d{2}\b/), null, 'never a bare campaign code');

// a box added late counts in the week its intro was sent, and never later than its creation
const intro = (n, c) => extractLeads({ campaigns: { def, boxes: [box('z', 'Late', '5001', '1', { c, n })] } })[0].created;
assert.equal(lastWeek(intro('H01 — Harvey. ✅ Intro sent 2026-12-21 (seed)', at(28)) + 7 * 86400000).start, '2026-12-21');
assert.equal(intro('Intro sent 2026-12-24', at(22)), at(22));
assert.equal(intro('Intro sent soon', at(22)), at(22));

// Harvey (H01): companies its own server emailed, on top of the ones in Streak
const sent = (prospect_id, d) => ({ prospect_id, status: 'sent', sent_at: `2026-12-${d}T23:17:48` });
const reached = reachedCompanies({
  companies: [{ id: 'g', name: 'Gearbrain' }, { id: 's', name: 'Sparkout Tech Solutions' }, { id: 'f', name: 'Found only' }, { id: 'm', name: 'Metro' }],
  prospects: [{ id: 'g1', company_id: 'g' }, { id: 'g2', company_id: 'g' }, { id: 's1', company_id: 's' }, { id: 'f1', company_id: 'f' }, { id: 'm1', company_id: 'm' }],
  emails: [sent('g1', 23), sent('g2', 23), sent('s1', 15), sent('m1', 15), { prospect_id: 'f1', status: 'pending_review' }],
  threads: [{ prospect_id: 'g2', intent: 'interested', status: 'open', stage: '', updated_at: '2026-12-24T10:00:00', messages: [{ sender: 'prospect', timestamp: '2026-12-24T10:00:00' }] }],
  crm: [{ prospect_id: 'm1', stage: 'Meeting booked', updated_at: at(24) }],
});
assert.deepEqual(reached.map((x) => x.name), ['Gearbrain', 'Sparkout Tech Solutions', 'Metro'], 'found but not emailed is not counted');
const h01 = { code: 'H01', pipe: 'campaigns', stage: '5001', last_in: 0, last_out: 0, stage_at: 0, country: '' };
const both = addHarvey([{ ...h01, key: 'k1', name: 'Sparkout', created: at(16) }, { ...h01, key: 'k2', name: 'Matys', created: at(21), last_out: at(21) }, ...rows], reached);
assert.equal(both.filter((x) => x.code === 'H01').length, 4, 'a company in both places is counted once');
const hr = buildReport({ rows: both, now }), hv = hr.campaigns.find((c) => c.code === 'H01');
assert.deepEqual([hv.label, hv.new, hv.new_before, hv.emailed, hv.replies, hv.calls], ['Harvey (H01)', 2, 2, 2, 1, 1]);
assert.ok(reportEmail(hr, 'https://sales.gershon.ai').html.includes('href="https://sales.gershon.ai/#harvey"'), 'no Streak link for a company that has no box');

// Worker side: stored once, sent once, and still stored when no Resend key exists
function fakeEnv(extra = {}) {
  const store = new Map();
  const DB = { prepare: (sql) => { let a = []; const q = {
    bind: (...x) => { a = x; return q; },
    first: async () => (sql.includes('harvey_meta') ? extra.ingest && { v: String(extra.ingest) } : store.has(a[0]) ? { v: store.get(a[0]) } : null),
    all: async () => (sql.includes('harvey_') ? { results: [] } : { results: [...store.keys()].filter((k) => k.startsWith('report:')).sort().reverse().map((k) => ({ k })) }),
    run: async () => { store.set(a[0], a[1]); },
  }; return q; } };
  DB.batch = async () => [];
  return { store, DB, STREAK_API_KEY: 'x', CAMPAIGNS_PIPELINE_KEY: 'C', APP_URL: 'https://sales.gershon.ai', DIGEST_TO: 't', DIGEST_FROM: 'f', ...extra };
}
const streak = async (env, path) => (path.endsWith('/boxes') ? boxes : def);
const env = fakeEnv();
await runReport(env, { streak, due: 3, now });
assert.equal(JSON.parse(env.store.get('report:2026-12-21')).emailed_at, null);
assert.equal((await reportApi(new URL('https://x/api/report?week=2026-12-21'), env, streak, async () => 0)).email, undefined);
let mails = [];
env.RESEND_API_KEY = 'k';
const fetchFn = async (u, o) => { mails.push(JSON.parse(o.body)); return { ok: true }; };
await runReport(env, { streak, now, fetchFn });
await runReport(env, { streak, now, fetchFn });
assert.equal(mails.length, 1, 'sent once');
assert.ok(mails[0].subject && mails[0].html && mails[0].text);
assert.deepEqual(JSON.parse(env.store.get('report:2026-12-21')).missing.includes("Harvey's server"), true, 'a silent Harvey server is reported');
const fresh = fakeEnv({ ingest: now - 60000 });
assert.equal((await runReport(fresh, { streak, now })).missing.includes("Harvey's server"), false);
const down = fakeEnv();
await assert.rejects(runReport(down, { streak: async () => { throw new Error('down'); }, now }), /could not be read/);
assert.equal(down.store.has('report:2026-12-21'), false, 'no report of zeros');
console.log('report.test: ok');
