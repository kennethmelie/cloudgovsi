# CloudGovSI

Government contract capture for CloudOneSoftware LLC. Formerly GovNexus. No AWS.

- **Finds** opportunities on SAM.gov and NJSTART from their public search pages, every morning and on demand, and from Public Purchase and IonWave bid-notice emails as they arrive. CloudGovSI never signs in anywhere. Every result links straight to its listing.
- **Scores** each one with Claude for pWin as prime contractor, with no subcontractors. A 70–100% slider (default 85%) sets the bar.
- **Breaks down** a selected contract into requirement tabs: eligibility, technical, forms and certifications, pricing, past performance, personnel, submission, and a compliance matrix.
- **Fills** the application with Claude from the capture profile, and asks for anything only the company knows.
- **Never submits.** You submit on the portal yourself and record the confirmation number.

## Stack

| Layer | Service |
|---|---|
| Web app and API | Cloudflare Worker `cloudgovsi` with static assets |
| Reading SAM.gov, NJSTART, Public Purchase and solicitation pages | Cloudflare Browser Rendering, public pages only |
| Daily scan | Cloudflare Cron Trigger, 6:17 AM Eastern |
| Public Purchase and IonWave bid emails | Cloudflare Email Routing to the Worker, `bids@in.cloudonesoftware.com` |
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
