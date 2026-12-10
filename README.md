# CloudGovSI

Multi-company government contract capture, operated by CloudOneSoftware LLC. Formerly GovNexus. No AWS. See docs/ARCHITECTURE.md for the architecture and the multi-tenant security model.

- **Finds** opportunities from the SAM.gov API, NJSTART, Grants.gov, agency forecasts (DHS, GSA Acquisition Gateway) and local bid pages every morning and on demand, and from Public Purchase, IonWave, BidNet Direct and APEX bid-match emails as they arrive. CloudGovSI never signs in anywhere. Every result links straight to its listing.
- **Scores** each one with Claude for pWin as prime contractor, with no subcontractors. A 70–100% slider (default 85%) sets the bar.
- **Breaks down** a selected contract into requirement tabs: eligibility, technical, forms and certifications, pricing, past performance, personnel, submission, and a compliance matrix.
- **Fills** the application with Claude from the capture profile, and asks for anything only the company knows.
- **Never submits.** You submit on the portal yourself and record the confirmation number.

## Features

Built to close the gaps with CLEATUS (cleat.ai), using public data and Claude, with no paid data feeds and no logins:

| Area | What CloudGovSI does |
|---|---|
| Sources | SAM.gov, NJSTART and Grants.gov scanned each morning; Public Purchase and IonWave (e.g. KU eBids) bid emails as they arrive; recompete forecasts from USAspending |
| Check a solicitation | Paste any solicitation link (or its text) into one dialog: pWin as prime, every requirement by area with met / gap / confirm, key dates, then one click to have Claude fill the application |
| Qualification | Prime-only pWin with a 70–100% bar; weighted go / no-go agent with conditions to bid |
| Subcontractor tab | Bids you can't win as prime re-scored for a sub role (scope, work share, likely primes); subcontracting notices from SBA SUBNet, read each morning and scored for fit; primes to team with from USAspending awards in your NAICS codes, ranked by fit, with contact and status tracking; teaming emails drafted for you to send yourself |
| Market intel | Comparable past awards, likely incumbent, competitors and price benchmarks from USAspending.gov |
| Capture | Kanban and table boards, owner and value per pursuit, capture plan (win themes, discriminators, ghosting, risks), milestones counted back from the due date, tasks, notes, calendar |
| Proposals | Requirement tabs and compliance matrix; Claude fills the application from the profile and the document hub; Sources Sought / RFI response mode; red-team risk review; Word response and Excel compliance matrix exports; executive briefing |
| Watching | Amendment watch on tracked pursuits, stale-pursuit flags, past-due pursuits moved to No bid, deadline reminders, morning digest |
| Contacts | Contracting officer and contract specialist pulled from the solicitation; Claude drafts a compliant questions email that you review and send yourself |
| Outcomes | Win/loss records with reason, awardee and amount; reports on pipeline, sources, decisions and win rate |
| Integrations | Alert email, Slack, Teams and a generic webhook; REST endpoint and an MCP server (Claude, ChatGPT) with workspace API keys |
| Governance | Row-level security on every table, RS256 tokens, hash-chained audit ledger with CSV export, nothing submitted or sent without a person |

Not covered (they need licensed data or account logins): 1.4M-contractor teaming search, 50,000 SLED portals, contracting officer org charts, DLA DIBBS, GSA eBuy / PIEE task orders, Canada, HubSpot and Salesforce sync, GovCloud hosting.

## Stack

| Layer | Service |
|---|---|
| Website and app | Cloudflare Worker `cloudgovsi`: public site at https://cloudgovsi.com, app at https://cloudgovsi.com/app/ |
| Reading SAM.gov, NJSTART, Public Purchase and solicitation pages | Cloudflare Browser Rendering, public pages only |
| Daily scan | Cloudflare Cron Trigger, 6:17 AM Eastern |
| Document hub files | Cloudflare R2 bucket `cloudgovsi-docs` |
| Alerts | Cloudflare Email Routing send binding, from `alerts@cloudgovsi.com` |
| Public Purchase and IonWave bid emails | Cloudflare Email Routing to the Worker, `bids@cloudgovsi.com` |
| Database, sign-in | Supabase project `dnaevwrtftxgdgnhiyqf` (US East) |
| AI | Claude API |
| Code | GitHub `cloudgovsi`, deployed by Cloudflare Workers Builds |

## Security

- Supabase row-level security on every table, keyed by `workspace_id`. Owners, editors and viewers.
- Access tokens verified in the Worker with RS256 only.
- Hash-chained audit ledger in Postgres. Rows cannot be updated or deleted. "Verify chain" recomputes every hash.
- "Submitted" can only be recorded after the person attests they pressed submit on the portal.
- Secrets live in Cloudflare, never in the repo.
- The site sends `noindex` and blocks all crawlers.

## Layout

```
src/index.ts          API routes and the daily cron
src/pipeline.ts       scan, score, requirements, drafting
src/sources/sam.ts    optional SAM.gov API (when a key is set)
src/sources/browser.ts public search pages (SAM.gov, NJSTART)
src/sources/email.ts  Public Purchase and IonWave bid emails: sender checks and parsing
src/prompts.ts        Claude prompts
src/auth.ts           RS256 token check
src/db.ts             Supabase REST client
public/               the board, requirement tabs and submission screens
supabase/migrations/  database schema
docs/SETUP.md         one-time setup, step by step
```

Setup: see [docs/SETUP.md](docs/SETUP.md).
