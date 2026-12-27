import assert from 'node:assert/strict';
import { buildLinkedin, linkedinWeek, fetchLinkedin } from '../src/linkedin.js';
import { buildReport, reportEmail } from '../src/report.js';
const now = Date.parse('2026-12-28T12:00:00Z');
const c = (id, source, name, status, started_at, last_day, n = [0, 0, 0, 0], waiting = 0) => ({ id, source, name, status, started_at, last_day, invites: n[0], accepted: n[1], messages: n[2], replies: n[3], waiting });
const data = { generated_at: 'x', campaigns: [
  c('b26', 'botdog', '26 - Radar - Prospects', 'running', '2026-06-16', '2026-12-27', [500, 200, 90, 30]),
  c('e26', 'campaign', '26 - Radar Prospects <new>', 'running', '2026-12-25T15:00:00Z', null, [0, 0, 0, 0], 3560),
  c('b34', 'botdog', '34 - CC03 US Expansion', 'running', '2026-11-27', '2026-12-25', [347, 95, 203, 20]),
  c('b17', 'botdog', '17 - Contacts', 'running', '2026-04-08', '2026-12-16', [741, 324, 567, 91]),
  c('b5', 'botdog', '5 - CES', 'running', '2025-11-03', '2026-04-01', [56, 13, 10, 1]),
  c('b73', 'botdog', '73 - CC12 FDA', 'running', '2026-12-07', null),
  c('e77', 'campaign', '77 - Intro', 'completed', '2026-12-17', '2026-12-19', [0, 0, 24, 2]),
  c('e60', 'campaign', '60 - Old', 'completed', '2026-10-01', '2026-10-02', [0, 0, 5, 0]),
  c('e78', 'campaign', '78 - Shortlist', 'running', '2027-01-04T14:00:00Z', null, [0, 0, 0, 0], 31),
  c('e79', 'campaign', '79 - Fresh', 'running', '2026-12-27T14:00:00Z', null, [0, 0, 0, 0], 4),
], daily: [
  { c: 'b26', d: '2026-12-20', i: 9, a: 9, m: 9, r: 9 }, { c: 'b26', d: '2026-12-21', i: 5, a: 2, m: 1, r: 0 }, { c: 'e26', d: '2026-12-27', i: 3, a: 0, m: 0, r: 1 },
  { c: 'b34', d: '2026-12-28', i: 7, a: 0, m: 0, r: 0 },
] };
const L = buildLinkedin(data, { now }).campaigns, by = (s) => L.find((x) => x.label.startsWith(s));
assert.deepEqual(L.map((x) => x.label), ['79 - Fresh', '26 - Radar Prospects <new>', 'SelectUSA Alumni (CC03)', '17 - Contacts', '78 - Shortlist', '77 - Intro'], 'idle Botdog and old finished campaigns are left out');
assert.deepEqual([by('26').invites, by('26').waiting, by('26').health], [500, 3560, 'green'], 'same number: one row');
assert.deepEqual([by('78').state, by('77').state, by('17').health, by('79').health], ['scheduled', 'finished', 'red', 'green']);
const w = linkedinWeek(data, '2026-12-21', '2026-12-27', { now });
assert.deepEqual(w.campaigns, [{ label: '26 - Radar Prospects <new>', invites: 8, accepted: 2, messages: 1, replies: 1 }], 'Monday to Sunday only, both sources');
const r = buildReport({ rows: [], now, linkedin: data });
const m = reportEmail(r, 'https://s');
assert.ok(m.html.includes('Radar Prospects &lt;new&gt;') && m.text.includes('8 invited'));
assert.ok(reportEmail(buildReport({ rows: [], now }), 'https://s').text.includes('Could not read campaign.gershon.ai'));
// a campaign that moved: paused in Botdog, running in Campaign, totals kept
const moved = buildLinkedin({ ...data, campaigns: data.campaigns.map((x) => (x.id === 'b26' ? { ...x, status: 'paused' } : x)) }, { now }).campaigns.find((x) => x.label.startsWith('26'));
assert.deepEqual([moved.state, moved.invites], ['running', 500]);
// the key is made once, sent only to the campaign database, and only its hash is meant to be copied
const store = new Map();
const env = { RADAR_URL: 'https://r', RADAR_ANON: 'a', DB: { prepare: (sql) => { let a; const q = { bind: (...x) => { a = x; return q; }, first: async () => (store.has(a[0]) ? { v: store.get(a[0]) } : null), run: async () => { if (!(/DO NOTHING/.test(sql) && store.has(a[0]))) store.set(a[0], a[1]); } }; return q; } } };
const keys = [];
const ok = async (u, o) => { keys.push(JSON.parse(o.body).p_key); return { ok: true, status: 200, json: async () => data }; };
await fetchLinkedin(env, ok); await fetchLinkedin(env, ok);
assert.equal(keys[0], keys[1]); assert.match(keys[0], /^[0-9a-f]{64}$/); assert.match(store.get('campaign_link_sha256'), /^[0-9a-f]{64}$/); assert.notEqual(store.get('campaign_link_sha256'), keys[0]);
await assert.rejects(fetchLinkedin(env, async () => ({ ok: false, status: 403 })), /not linked yet/);
console.log('linkedin.test: ok');
