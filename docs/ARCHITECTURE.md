# CloudGovSI architecture

CloudGovSI is a multi-company (multi-tenant) government-contract capture platform. CloudOneSoftware runs it as the
operator and uses it for its own bids; other companies sign up and get their own walled-off workspace.

## Components

| Layer | Service | What it does |
|---|---|---|
| Web and API | Cloudflare Worker `cloudgovsi` (src/index.ts) | Serves the site from /public and the API under /api/*, /mcp |
| Data | Supabase Postgres (project dnaevwrtftxgdgnhiyqf) | All company data, with row-level security on every table |
| Sign-in | Supabase Auth, email codes | No passwords |
| Files | Cloudflare R2 `cloudgovsi-docs` | Uploaded documents, stored under `<workspace id>/<doc id>/<name>` |
| AI | Anthropic API (claude.ts) | Scoring, requirements, win strategy, drafting, evaluator review; metered per workspace |
| Hosted browser | Cloudflare Browser Rendering | Last resort for public pages that need JavaScript, capped at one minute |
| Email in | Cloudflare Email Routing to the Worker | bids@ (operator) and bids+<token>@ (each company) |
| Schedules | Worker crons | 11:17 UTC daily brief; every 10 minutes the campaign queue and one customer's daily run |
| Deploy | GitHub kennethmelie/cloudgovsi to Cloudflare Workers Builds | Every push to main deploys |

## Modules (src)

- **tenancy.ts**: workspaces, plans and pricing, seats and free adviser seats, encrypted per-company secrets, usage metering, operator console (counts only).
- **pipeline.ts, sources/**: SAM.gov, NJSTART, Grants.gov, USAspending recompetes, emails (Public Purchase, IonWave, BidNet, APEX bid match, news newsletters); scoring and requirements.
- **watch.ts**: watched public pages: local bids, agency forecasts (DHS APFS feed, GSA Acquisition Gateway), news feeds, grant signals.
- **firstwin.ts, campaign.ts**: First Win shortlist and runbooks; governed auto campaign (11 gates, human approval and submit).
- **winplan.ts, agents.ts**: win strategy (Section L/M outline, themes, feature-benefit-proof), drafting guidance, evaluator review, capture plans.
- **vault.ts, docs.ts**: 27 compliance document slots, submission bundles, document library.
- **apex.ts, readiness.ts**: APEX Accelerator relationship, DoD Goals and Metrics readiness, certifications, NJ readiness, capability statement, events, financing.
- **agreements.ts, sub.ts**: subcontracting finder, primes, teaming drafts, agreement review.
- **intel.ts**: GSA CALC+ labor rates, contact history.

## Multi-tenant security model

Every request is tied to one workspace, and isolation is enforced in layers so one failing layer does not expose another company.

1. **Identity.** Supabase JWT on every /api call. API keys (read-only) and MCP map to one workspace.
2. **Workspace pick.** `pickWorkspace` only returns a workspace the user is a member of; an unknown x-workspace header falls back to the user's own.
3. **Row-level security.** Every table in `public` has RLS on with per-action policies through `private.has_role(workspace_id, role)`: viewer reads, editor writes, owner manages members, keys, settings and invites. Secrets are unreadable by any user.
4. **Roles in the API.** Viewers (including free adviser seats such as an APEX counselor) can read and comment only; any other write or AI-spending request is refused before work starts.
5. **Per-company environment.** `tenantEnv` gives each request its own SAM.gov key (never the operator's), plan limits and usage meter; suspended or over-limit workspaces cannot start AI work.
6. **Files.** Storage keys start with the workspace id; the database refuses any other key and the server re-checks the prefix before reading or deleting.
7. **Outbound fetches.** User-supplied links must be public https hosts: no IP literals, localhost, internal names, or CloudGovSI's own and infrastructure hosts.
8. **Links shown to users** are https only (database check constraints).
9. **Audit ledger** is append-only for users.
10. **Inbound email** is accepted only from known senders that pass SPF, DKIM or ARC, and lands only in the workspace whose inbox token it was sent to.
11. **Operator console** reads counts through a security-definer function; it never returns a company's content.
12. **Browser hardening.** Content-Security-Policy, HSTS, X-Frame-Options DENY, nosniff and Referrer-Policy on the site; API responses are no-store, and HTML reports run no scripts.

## Non-functional requirements

| Area | How it is met |
|---|---|
| Availability | Cloudflare edge; `GET /api/health` checks database, storage and configuration (200 or 503) for an uptime monitor |
| Reliability | AI calls retried twice on rate limit, overload or network error with backoff, 4-minute cap each; external feeds time out at 15–40 s; hosted browser capped at 1 minute |
| Error handling | Database errors mapped to plain messages; unexpected errors return "Reference <id>" and are logged with the stack; no internals reach users |
| Observability | One JSON log line per API call (request id, route, status, ms, workspace, AI calls); `x-request-id` header; Workers observability on |
| Limits | 1 MB per API request (uploads 20 MB); agreement review 200,000 characters; plan limits on AI actions, seats and daily submissions |
| Performance | Database queries under 50 ms; responses compressed (zstd); main data load about 1.4 MB raw in about 250 ms; AI work 1–2.5 minutes |
| Security | See the multi-tenant security model above; dependencies at 0 known vulnerabilities (npm audit, production) |
| Data integrity | Re-drafts keep the previous draft; audit ledger append-only; migrations in the repo match the versions recorded in the database |

## Operating notes

- Migrations live in supabase/migrations and are applied to the project as they are written.
- Tests (scratch harness) cover scoring, campaign gates, vault, First Win, scenarios, markings, watch feeds, APEX readiness, pricing, financing, win plan prompts, readiness, email sender checks and link safety.
- AI latency is the main wait: win strategy about 2.5 minutes, draft about 2 minutes, evaluator review about 70 seconds. Database queries run well under 50 ms.
- Greybox suite (run live against the API with a member token): authentication, workspace header spoofing, cross-company ids, read-only seats, direct database API attacks, link safety, size limits and error hygiene.
- Future: page the main data load (archive old No-bid and Lost bids) once a workspace passes a few thousand bids.
- Open items: a transactional email provider for sign-in codes to outside companies; card checkout (plans are confirmed by the operator and invoiced); BidNet Direct registration.
