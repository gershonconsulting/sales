// LinkedIn campaigns run in campaign.gershon.ai, plus the ones still running in Botdog that it keeps a copy of.
// They count people, not companies, so their numbers are shown beside the Streak campaigns and never added to them.
// Data: Supabase function sales_campaigns (sql/campaign_sales_campaigns.sql), read-only totals and daily counts.
import { campaignLabel, health } from './claude-campaigns.js';

const DAY = 86400000;
const SHOWN_DAYS = 30; // a campaign that is finished, or left idle in Botdog, disappears after this
const number = (name) => (/^\s*(\d+)\s*-/.exec(name) || [])[1] || null;
const codeIn = (name) => (/\b(CC\d{2,})\b/i.exec(name) || [])[1]?.toUpperCase() || null;
const nyDay = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t));
const COUNTS = ['invites', 'accepted', 'messages', 'replies'];

// Same number in Campaign and in Botdog (26, 28) = one campaign that moved: one row, counts added up.
export function buildLinkedin(data, { names, now = Date.now() } = {}) {
  const groups = new Map();
  // Campaign first, so its name and status win over the Botdog copy
  for (const c of [...data.campaigns].sort((a, b) => (a.source === 'campaign' ? 0 : 1) - (b.source === 'campaign' ? 0 : 1))) {
    const k = number(c.name) || c.id;
    const g = groups.get(k);
    if (!g) { groups.set(k, { ...c, ids: [c.id] }); continue; }
    g.ids.push(c.id);
    for (const f of COUNTS) g[f] += c[f];
    if (c.last_day && (!g.last_day || c.last_day > g.last_day)) g.last_day = c.last_day;
  }
  const today = Date.parse(nyDay(now));
  const list = [...groups.values()].map((g) => {
    const last = g.last_day ? Date.parse(g.last_day) : null;
    const start = Date.parse(g.started_at || '') || 0;
    const state = g.status === 'completed' ? 'finished' : start > now ? 'scheduled' : g.status === 'paused' ? 'paused' : 'running';
    const h = health(last, today);
    // started recently and nothing sent yet is not "stopped"
    const fresh = !last && start && now - start <= 3 * DAY;
    const code = codeIn(g.name);
    return {
      // a campaign that also has a code in Streak is written like everywhere else: "SelectUSA Alumni (CC03)"
      ids: g.ids, code, label: code ? campaignLabel(code, names) : g.name, state, starts_at: state === 'scheduled' ? g.started_at : null,
      health: state !== 'running' ? 'none' : fresh ? 'green' : h.health, idle_days: h.idle_days,
      waiting: g.waiting, ...Object.fromEntries(COUNTS.map((f) => [f, g[f]])),
      botdog_only: g.source === 'botdog',
    };
  }).filter((c) => (c.state === 'finished' || c.botdog_only ? c.idle_days != null && c.idle_days <= SHOWN_DAYS : true));
  const rank = { running: 0, paused: 1, scheduled: 2, finished: 3 };
  list.sort((a, b) => rank[a.state] - rank[b.state] || (a.idle_days ?? 0) - (b.idle_days ?? 0) || b.invites - a.invites);
  return { generated_at: data.generated_at, campaigns: list };
}

// Counts between two New York days, both included; campaigns with nothing in the period are left out
export function linkedinWeek(data, from, to, opts) {
  const rows = buildLinkedin(data, opts).campaigns.map((c) => {
    const days = data.daily.filter((d) => c.ids.includes(d.c) && d.d >= from && d.d <= to);
    const sum = (k) => days.reduce((n, d) => n + d[k], 0);
    return { label: c.label, invites: sum('i'), accepted: sum('a'), messages: sum('m'), replies: sum('r') };
  }).filter((c) => COUNTS.some((f) => c[f] > 0));
  return { campaigns: rows, totals: Object.fromEntries(COUNTS.map((f) => [f, rows.reduce((n, c) => n + c[f], 0)])) };
}

/* ---------------- Worker side ---------------- */
const get = async (env, k) => (await env.DB.prepare('SELECT v FROM settings WHERE k=?').bind(k).first())?.v ?? null;
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

// The Worker makes its own key. Only its SHA-256 is ever copied to the campaign database.
async function linkKey(env) {
  let key = await get(env, 'campaign_link_key');
  if (!key) {
    await env.DB.prepare('INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO NOTHING').bind('campaign_link_key', hex(crypto.getRandomValues(new Uint8Array(32)))).run();
    key = await get(env, 'campaign_link_key'); // another request may have written first
  }
  const sha = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  if ((await get(env, 'campaign_link_sha256')) !== sha) await env.DB.prepare('INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind('campaign_link_sha256', sha).run();
  return key;
}

export async function fetchLinkedin(env, fetchFn = fetch) {
  if (!env.RADAR_URL || !env.RADAR_ANON) throw new Error('not configured');
  const r = await fetchFn(env.RADAR_URL + '/rest/v1/rpc/sales_campaigns', {
    method: 'POST',
    headers: { apikey: env.RADAR_ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_key: await linkKey(env) }),
  });
  if (r.status === 401 || r.status === 403 || r.status === 404) throw new Error('not linked yet');
  if (!r.ok) throw new Error('answered ' + r.status);
  return r.json();
}
