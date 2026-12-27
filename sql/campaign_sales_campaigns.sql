-- Apply on Supabase project "radar" (pkzeeqehwmtnqxdpdesl), which holds the campaign.gershon.ai data.
-- Read-only link for sales.gershon.ai: one private table and one function. Touches no existing table or row.
-- The Worker creates its own key and keeps it in D1; only the key's SHA-256 (D1 settings 'campaign_link_sha256') goes here:
--   insert into private.sales_links (workspace_id, key_sha256) values ('<workspace>', '<sha256>');
-- A key reads one workspace only. The function returns totals and daily counts, never a person's name or a message.

create table if not exists private.sales_links (
  workspace_id uuid primary key references public.campaign_workspaces(id) on delete cascade,
  key_sha256 text not null unique check (key_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table private.sales_links enable row level security;
revoke all on private.sales_links from public, anon, authenticated;

create or replace function public.sales_campaigns(p_key text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, campaign_engine, pg_temp as $$
declare ws uuid;
begin
  select workspace_id into ws from private.sales_links where key_sha256 = encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  if ws is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return (with sent as (
    select ct.campaign_id, i.type, coalesce(i.resolved_at, i.created_at) ts
      from dispatch_intents i join campaign_contacts ct on ct.id = i.contact_id
      where ct.workspace_id = ws and i.status = 'sent'
  ), rep as (
    select ct.campaign_id, ct.id, min(m.sent_at) ts
      from campaign_contacts ct join inbox_messages m on m.contact_id = ct.id and m.direction = 'in'
      where ct.workspace_id = ws group by 1, 2
  ), ev as (
    select campaign_id, (ts at time zone 'America/New_York')::date d, (type = 'invite')::int i, 0 a, (type <> 'invite')::int m, 0 r from sent
    union all select campaign_id, (connected_at at time zone 'America/New_York')::date, 0, 1, 0, 0 from campaign_contacts
      where workspace_id = ws and invite_sent_at is not null and connected_at >= invite_sent_at
    union all select campaign_id, (ts at time zone 'America/New_York')::date, 0, 0, 0, 1 from rep
    union all select campaign_id, day, invites, accepted, messages, replies from history_daily
      where workspace_id = ws and invites + accepted + messages + replies > 0
  ), daily as (
    select campaign_id c, d, sum(i)::int i, sum(a)::int a, sum(m)::int m, sum(r)::int r from ev group by 1, 2
  ), tot as (
    select c, sum(i)::int i, sum(a)::int a, sum(m)::int m, sum(r)::int r, max(d) last_day from daily group by 1
  ), camps as (
    select c.id, 'campaign' source, c.name, c.status, c.started_at,
      (select count(*) from campaign_contacts x where x.campaign_id = c.id and x.state in ('queued', 'looked_up')) waiting,
      coalesce(t.i, 0) invites, coalesce(t.a, 0) accepted, coalesce(t.m, 0) messages, coalesce(t.r, 0) replies, t.last_day
      from campaigns c left join tot t on t.c = c.id
      where c.workspace_id = ws and c.status not in ('archived', 'draft')
    union all
    select h.id, 'botdog', h.name, h.status, h.created_at, 0,
      coalesce((h.stats->>'invites')::int, 0), coalesce((h.stats->>'accepted')::int, 0),
      coalesce((h.stats->>'messages')::int, 0), coalesce((h.stats->>'replies')::int, 0), t.last_day
      from history_campaigns h left join tot t on t.c = h.id
      -- paused and finished ones too: a campaign that moved to Campaign is stopped in Botdog and keeps its totals there
      where h.workspace_id = ws and h.status <> 'archived'
  )
  select jsonb_build_object('generated_at', now(),
    'campaigns', coalesce((select jsonb_agg(to_jsonb(z) order by z.name) from camps z), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(to_jsonb(y) order by y.d, y.c) from daily y where y.d > current_date - 45), '[]'::jsonb)));
end $$;
revoke all on function public.sales_campaigns(text) from public;
grant execute on function public.sales_campaigns(text) to anon;
