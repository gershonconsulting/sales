// Monday report: one weekly report for every campaign, stored in D1 (settings 'report:<week start>'),
// shown on the Report page and emailed. Weeks run Monday to Sunday, New York time.
import { summarize, refreshCampaigns, campaignNames, norm } from './claude-campaigns.js';
import { harveyReached } from './harvey.js';
import { fetchLinkedin, linkedinWeek } from './linkedin.js';

export const REPORT_HOUR = 7; // New York time, Monday
const TZ = 'America/New_York';
const DAY = 86400000;
// one-off or finished campaigns: no daily objective
const NO_TARGET = new Set(['CC08', 'CC09', 'CC11']);
const QUIET_DAYS = 30;

const fmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' });
export function nyParts(t) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, weekday: p.weekday };
}
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
// the instant a New York calendar day starts (UTC-4 or UTC-5)
export function nyMidnight(date) {
  for (const h of [4, 5]) {
    const t = Date.parse(`${date}T0${h}:00:00Z`);
    const p = nyParts(t);
    if (p.date === date && p.hour === 0) return t;
  }
  throw new Error('bad date ' + date);
}
// last complete Monday–Sunday week before `now`
export function lastWeek(now) {
  const p = nyParts(now);
  const back = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday);
  const next = addDays(p.date, -back);
  const start = addDays(next, -7);
  return { start, end: addDays(next, -1), from: nyMidnight(start), to: nyMidnight(next), prevFrom: nyMidnight(addDays(start, -7)) };
}
export const isReportTime = (t) => { const p = nyParts(t); return p.weekday === 'Mon' && p.hour === REPORT_HOUR; };

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function rangeLabel(a, b) {
  const [ya, ma, da] = a.split('-').map(Number), [yb, mb, db] = b.split('-').map(Number);
  const left = `${MON[ma - 1]} ${da}` + (ya !== yb ? `, ${ya}` : '');
  return `${left}–${ma === mb ? '' : MON[mb - 1] + ' '}${db}, ${yb}`;
}

// Harvey (H01) has two senders: Olivier's mailbox (in Streak) and Harvey's own server (not in Streak).
// A company known to both is counted once; its Streak name can be shorter ("Sparkout" / "Sparkout Tech Solutions").
export function addHarvey(rows, reached) {
  const out = rows.map((r) => ({ ...r }));
  const streak = out.filter((r) => r.code === 'H01');
  const extra = [];
  for (const h of reached) {
    const n = norm(h.name);
    const s = streak.find((r) => { const k = norm(r.name); return k && (n === k || n.startsWith(k + ' ')); });
    if (!s) { extra.push(h); continue; }
    s.created = Math.min(s.created || h.created, h.created);
    s.last_in = Math.max(s.last_in, h.last_in);
    s.last_out = Math.max(s.last_out, h.last_out);
    if (s.pipe === 'campaigns' && s.stage === '5001' && h.stage > s.stage) { s.stage = h.stage; s.stage_at = h.stage_at; }
  }
  return [...out, ...extra];
}

export function buildReport({ rows, overrides = {}, meta = {}, now = Date.now(), previous = null, due = null, missing = [], linkedin = null, names }) {
  const w = lastWeek(now);
  const inWeek = (t) => t >= w.from && t < w.to;
  const s = summarize(rows, { overrides, meta, now });
  // stage dates tell when a call was booked; without them the weekly number is unknown, not zero
  const hasStageDates = rows.some((r) => r.stage_at);
  const all = s.campaigns.map((c) => {
    const L = c.leads;
    const news = L.filter((l) => inWeek(l.created));
    const replied = L.filter((l) => l.real && inWeek(l.last_in));
    const called = L.filter((l) => l.level >= 4 && inWeek(l.stage_at));
    const check = L.filter((l) => l.toCheck && inWeek(l.last_in));
    const perDay = c.target != null ? c.target : NO_TARGET.has(c.code) ? null : s.daily_target;
    const before = previous && previous.campaigns.find((x) => x.code === c.code);
    return {
      code: c.code, label: c.label, health: c.health, idle_days: c.idle_days,
      new: news.length, new_before: L.filter((l) => l.created >= w.prevFrom && l.created < w.from).length,
      target: perDay ? perDay * 7 : null,
      emailed: L.filter((l) => inWeek(l.last_out)).length,
      replies: replied.length, replies_before: before ? before.replies : null,
      calls: hasStageDates ? called.length : null, to_check: check.length,
      to_date: { reached: c.reached, replies: c.replies, calls: c.calls, signed: c.signed, reply_rate: c.reply_rate },
      leads: [...new Set([...called, ...replied, ...check])].map((l) => ({ key: l.key, name: l.name, country: l.country, stage: l.stage_name, kind: called.includes(l) ? 'call' : l.real ? 'reply' : 'check' })),
    };
  });
  const quiet = all.filter((c) => c.idle_days == null || c.idle_days > QUIET_DAYS);
  const campaigns = all.filter((c) => !quiet.includes(c));
  const sum = (k) => campaigns.reduce((n, c) => n + (c[k] || 0), 0);
  const order = { call: 0, reply: 1, check: 2 };
  const leads = campaigns.flatMap((c) => c.leads.map((l) => ({ ...l, campaign: c.label }))).sort((a, b) => order[a.kind] - order[b.kind]);
  return {
    week: w.start, end: w.end, range: rangeLabel(w.start, w.end), generated_at: now,
    late_days: Math.floor((now - w.to) / DAY),
    totals: { new: sum('new'), new_before: sum('new_before'), target: sum('target'), emailed: sum('emailed'), replies: sum('replies'), calls: hasStageDates ? sum('calls') : null, to_check: sum('to_check') },
    campaigns: campaigns.map(({ leads: _, ...c }) => c), quiet: quiet.map((c) => c.label), leads, due, missing,
    // null = campaign.gershon.ai could not be read, which is not the same as nothing sent
    linkedin: linkedin && linkedinWeek(linkedin, w.start, w.end, { names, now }),
  };
}

/* ---------------- email ---------------- */
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n0 = (v) => (v == null ? '—' : String(v));
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const streakUrl = (key) => 'https://www.streak.com/a/boxes/' + encodeURIComponent(String(key).split(':').pop());
const leadUrl = (key, appUrl) => (String(key).startsWith('harvey:') ? `${appUrl}/#harvey` : streakUrl(key));
const KIND = { call: 'Call booked', reply: 'Replied', check: 'Email back, to check' };
const MAX_LEADS = 15;

export function reportEmail(r, appUrl) {
  const T = r.totals;
  const facts = [plural(T.new, 'new company', 'new companies'), plural(T.replies, 'reply', 'replies'), ...(T.calls == null ? [] : [plural(T.calls, 'call') + ' booked'])];
  const subject = `Sales by Gershon.AI - Gershon Consulting - Weekly report ${r.range} - ${facts.join(' · ')}`;
  const link = `${appUrl}/#report`;
  const headline = `${plural(T.new, 'new company', 'new companies')} added against a target of ${T.target} (${T.new_before} the week before). ${plural(T.replies, 'reply', 'replies')}${T.calls == null ? '' : `, ${plural(T.calls, 'call')} booked`}.`;
  const notes = [];
  if (r.due != null) notes.push(`${plural(r.due, 'open deal')} due for a follow-up in GC Pipeline.`);
  if (r.quiet.length) notes.push(`No activity for more than ${QUIET_DAYS} days: ${r.quiet.join(', ')}.`);
  if (r.missing.length) notes.push(`Could not read ${r.missing.join(', ')}, so these numbers are incomplete.`);
  if (!r.linkedin) notes.push('Could not read campaign.gershon.ai, so the LinkedIn campaigns are missing.');
  if (r.late_days > 0) notes.push(`Built ${plural(r.late_days, 'day')} after the week ended, so emails and replies can be undercounted.`);

  const td = 'padding:8px 6px;border-bottom:1px solid #e5e7eb;';
  const num = td + 'text-align:right;';
  const th = 'padding:6px;border-bottom:2px solid #d1d5db;font-size:12px;color:#4b5563;text-align:';
  const rows = r.campaigns.map((c) => `<tr><td style="${td}">${esc(c.label)}</td><td style="${num}"><b>${c.new}</b>${c.target ? ` / ${c.target}` : ''}</td><td style="${num}">${c.new_before}</td><td style="${num}">${c.emailed}</td><td style="${num}">${c.replies}</td><td style="${num}">${n0(c.calls)}</td></tr>`).join('');
  const shown = r.leads.slice(0, MAX_LEADS), more = r.leads.length - shown.length;
  const leads = shown.map((l) => `<tr><td style="${td}"><a href="${esc(leadUrl(l.key, appUrl))}" style="color:#1d4ed8">${esc(l.name)}</a></td><td style="${td}">${KIND[l.kind]}</td><td style="${td}">${esc(l.campaign)}</td></tr>`).join('');
  const li = (r.linkedin && r.linkedin.campaigns) || [];
  const liRows = li.map((c) => `<tr><td style="${td}">${esc(c.label)}</td><td style="${num}">${c.invites}</td><td style="${num}">${c.accepted}</td><td style="${num}">${c.messages}</td><td style="${num}">${c.replies}</td></tr>`).join('');
  const liHtml = !r.linkedin ? '' : `<h2 style="font-size:16px;margin:20px 0 4px">LinkedIn campaigns</h2>
${li.length ? `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px"><tr><th style="${th}left">Campaign</th><th style="${th}right">Invited</th><th style="${th}right">Accepted</th><th style="${th}right">Messages</th><th style="${th}right">Replies</th></tr>${liRows}</table><p style="margin:8px 0 0;color:#4b5563">People on LinkedIn, counted apart from the companies above.</p>` : '<p style="margin:0">Nothing sent this week.</p>'}`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1d1d1f;background-color:#ffffff;max-width:680px">
<h1 style="font-size:20px;margin:0 0 4px">Campaigns, ${esc(r.range)}</h1>
<p style="margin:0 0 16px">${esc(headline)}</p>
<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px"><tr><th style="${th}left">Campaign</th><th style="${th}right">New / target</th><th style="${th}right">Week before</th><th style="${th}right">Emailed</th><th style="${th}right">Replies</th><th style="${th}right">Calls</th></tr>${rows}</table>
${liHtml}
<h2 style="font-size:16px;margin:20px 0 4px">Who answered</h2>
${leads ? `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px">${leads}</table>${more > 0 ? `<p style="margin:8px 0 0">And ${more} more in the app.</p>` : ''}` : '<p style="margin:0">Nobody this week.</p>'}
${notes.map((x) => `<p style="margin:12px 0 0">${esc(x)}</p>`).join('')}
<p style="margin:20px 0 0"><a href="${esc(link)}" style="color:#1d4ed8">Open the report in Sales by Gershon.AI</a></p>
</div>`;
  const text = [`Campaigns, ${r.range}`, headline, '',
    ...r.campaigns.map((c) => `${c.label}: ${c.new}${c.target ? '/' + c.target : ''} new (${c.new_before} the week before), ${c.emailed} emailed, ${plural(c.replies, 'reply', 'replies')}, ${n0(c.calls)} calls`),
    ...(r.linkedin ? ['', 'LinkedIn campaigns (people):', ...(li.length ? li.map((c) => `${c.label}: ${c.invites} invited, ${c.accepted} accepted, ${plural(c.messages, 'message')}, ${plural(c.replies, 'reply', 'replies')}`) : ['Nothing sent this week.'])] : []),
    '', 'Who answered:', ...(shown.length ? shown.map((l) => `- ${l.name}, ${KIND[l.kind].toLowerCase()}, ${l.campaign}: ${leadUrl(l.key, appUrl)}`) : ['Nobody this week.']),
    ...(more > 0 ? [`And ${more} more in the app.`] : []), '', ...notes, link].join('\n');
  return { subject, html, text };
}

/* ---------------- Worker side ---------------- */
const read = async (env, k, dflt = null) => {
  const r = await env.DB.prepare('SELECT v FROM settings WHERE k=?').bind(k).first();
  try { return r ? JSON.parse(r.v) : dflt; } catch (e) { return dflt; }
};
const write = (env, k, v) => env.DB.prepare('INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(k, JSON.stringify(v)).run();

async function build(env, { cache, due, now }) {
  const previous = await read(env, 'report:' + addDays(lastWeek(now).start, -7));
  const linkedin = await fetchLinkedin(env).catch(() => null);
  const harvey = await harveyReached(env, now).catch(() => null);
  const missing = [...(cache.missing || []), ...(!harvey || harvey.stale ? ["Harvey's server"] : [])];
  return buildReport({ linkedin, names: await campaignNames(env), rows: harvey ? addHarvey(cache.rows, harvey.rows) : cache.rows, missing, overrides: await read(env, 'campaign_overrides', {}), meta: await read(env, 'campaign_meta', {}), previous, due, now });
}

// Monday job. The report is stored with its ready-made email, so it can still be sent if this Worker has no Resend key.
export async function runReport(env, { streak, due = null, now = Date.now(), fetchFn = fetch }) {
  const key = 'report:' + lastWeek(now).start;
  let r = await read(env, key);
  if (!r) {
    const cache = await refreshCampaigns(env, streak);
    // a report of zeros would be worse than none
    if (cache.missing.includes('GC Campaigns')) throw new Error('Streak GC Campaigns could not be read');
    r = await build(env, { cache, due, now });
    r.email = reportEmail(r, env.APP_URL);
    r.emailed_at = null;
    await write(env, key, r);
  }
  if (!r.emailed_at && env.RESEND_API_KEY) {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'sales-weekly-' + r.week },
      body: JSON.stringify({ from: env.DIGEST_FROM, to: [env.DIGEST_TO], ...r.email }),
    });
    if (res.ok) r.emailed_at = now; else r.email_error = `Resend ${res.status}`;
    await write(env, key, r);
  }
  return r;
}

// GET /api/report[?week=YYYY-MM-DD]: a stored Monday report, or a live view of last week until Monday's is stored
export async function reportApi(url, env, streak, due) {
  const { results } = await env.DB.prepare("SELECT k FROM settings WHERE k LIKE 'report:%' ORDER BY k DESC").all();
  const weeks = results.map((x) => x.k.slice(7));
  const latest = lastWeek(Date.now()).start;
  const week = url.searchParams.get('week') || latest;
  let r = await read(env, 'report:' + week);
  if (!r) {
    if (week !== latest) throw new Error('no report for ' + week);
    let cache = await read(env, 'campaigns_cache');
    if (!cache || Date.now() - cache.at > 30 * 60000) cache = await refreshCampaigns(env, streak);
    r = { ...(await build(env, { cache, due: await due(), now: Date.now() })), live: true };
  }
  const { email: _, ...out } = r;
  return { ...out, weeks: [...new Set([latest, ...weeks])].map((w) => ({ week: w, range: rangeLabel(w, addDays(w, 6)) })) };
}
