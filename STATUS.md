# STATUS — sales.gershon.ai (Sales by Gershon.AI)
Last updated: 2026-12-28 · v1.8.1

Deploy: push to `main` → Cloudflare Workers Builds (Worker `sales-gershon`). Details: HANDOFF.txt.

## Done ✅
- ✅ v1.9.1 Overview page too: its four verdict cards and bars have the dashboard display (dial in the card's own colour)
- v1.9.0 ✅ 2027-01-01 (Olivier: Campaign's dashboard display is "the norm for ALL dashboard of ALL our platform dashboards and summaries"): raised tiles, numbers that count up, dials next to percentages, bars that grow. Shared file ga-dash.js, copied unchanged from gershonconsulting/campaign docs/dashboard-standard. Display only, no figure changes. ❌ Not yet seen on the live site with real data.
- ✅ Chat, due follow-ups, drafts, Streak sync, Monday digest
- ✅ Funnel page (Radar → Botdog → Streak → GC Clients)
- ✅ Harvey H01 campaign page
- ✅ v1.7.0 Weekly report page (all campaigns, one report) + Monday 7 AM New York email; replaces the Monday digest email. Stored in D1 `settings.report:<Monday>`; emailed by the Worker if `RESEND_API_KEY` is set, otherwise `emailed_at` stays null for the Claude scheduled task to send
- ✅ v1.7.1 Overview: Call / meeting = Call Scheduled or any later stage in GC Campaigns + GC Pipeline, each company once (was: only boxes sitting in Call Scheduled); shown after Open deal
- ✅ v1.4.0 Overview page (all campaigns on one page)
- ✅ v1.4.1 Claude campaigns: "All campaigns" overview + one page per code (CC01, CC02, …) with its own funnel and dashboard
- ✅ v1.4.2 Settings page (sidebar → Account → Settings, or /#settings): paste the Streak API key, checked with Streak (`/v1/users/me`), saved in D1 `settings.streak_api_key`, pipeline syncs at once. Key saved here wins over the Cloudflare `STREAK_API_KEY` variable; only the last 4 characters are ever shown.

- ✅ v1.5.0 Campaigns dashboard: real name after each code (CC01 · E2 New Companies…, editable), health colours green ≤3 days idle / orange >3 / red >6, health tiles, coloured daily bars vs target, results-by-campaign stacked bars (replied / to check / no reply), 14-day activity heatmap, coloured funnel + outcome bar per campaign
- ✅ v1.5.1 Overview redesigned in the All-campaigns style: 4 traffic-light verdict cards (leads vs target, reply rate, deals moving, campaigns running), one funnel contact → client, health tiles, results-by-campaign bars, coloured daily bars vs target, pipeline stages coloured early/proposal/hot, clickable rows → campaign page (front-end only, same /api/overview data)
- ✅ v1.5.2 Due page explains itself: rule per stage, "nothing is sent from here", link to Drafts; buttons renamed Draft email / Draft LinkedIn / Draft emails for all

- ✅ v1.6.0 Botdog: API key box in Settings + daily status of every Botdog campaign (invited / accepted / replies, never-started campaigns in red)
- ✅ v1.6.1 Campaigns are written name first, code in brackets on every page: E2 Visa (CC01), FDA Registration (CC12), Harvey (H01)… Never show a bare code: use `campaignLabel` (src/claude-campaigns.js)

- ✅ v1.8.0 LinkedIn campaigns from campaign.gershon.ai (and Botdog campaigns it copies) on the Overview, in the campaign count and in the weekly report. Code src/linkedin.js. Same number in both = one campaign; a CCxx in the name = the Streak campaign, not counted twice. People, so never added to the company totals. Database link installed 2026-12-26 (private.sales_links)
- ✅ v1.8.1 Weekly report: Harvey (H01) also counts the companies emailed by Harvey's own server (D1 `harvey_*`), once each; a Streak box added late counts on the "Intro sent <date>" of its notes

## Open ❌
- ❌ Botdog API key to be pasted in Settings by Olivier
- ❌ v1.4.2 Settings page held for Olivier's OK (API key = secrets rule); then Olivier pastes the Streak key once.
- ❌ RADAR_FUNNEL_TOKEN worker secret (Radar part of the Funnel page)
- ❌ Clean false "2. Responded" boxes in Streak GC Campaigns (flagged on campaign pages)
- ❌ Pulse not linked to Radar prospects
- ❌ v2: Gmail replies → Streak notes; real next-step dates

## Tests
`npm test` (version, funnel, harvey, overview, campaigns, report, linkedin, settings, botdog)
