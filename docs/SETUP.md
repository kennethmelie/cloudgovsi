# CloudGovSI setup

- Website: https://cloudgovsi.com
- App: https://cloudgovsi.com/app/

CloudGovSI never signs in to a procurement portal. SAM.gov, NJSTART and Grants.gov are read from their public searches. Public Purchase and IonWave bids arrive by email.

The code is on GitHub at https://github.com/kennethmelie/cloudgovsi. The Supabase database is built and holds the CloudOneSoftware profile.

## 1. Deploy on Cloudflare from GitHub

1. Open https://dash.cloudflare.com/?to=/:account/workers-and-pages/create
2. Click **Continue with GitHub** and pick `kennethmelie/cloudgovsi`.
3. Project name: `cloudgovsi`. Build command: `npm ci`. Deploy command: `npx wrangler deploy`.
4. Click **Create and deploy**.

The deploy attaches `cloudgovsi.com` and `www.cloudgovsi.com` and creates their DNS records. If it fails with "a DNS record already exists", open https://dash.cloudflare.com/?to=/:account/cloudgovsi.com/dns/records, delete the parking `A`, `AAAA` or `CNAME` records for `cloudgovsi.com` and `www`, then click **Retry deployment**.

Every later push to `main` deploys on its own. Browser Rendering and Cron Triggers need the Workers Paid plan.

## 2. Add the secrets

1. Open https://dash.cloudflare.com/?to=/:account/workers/services/view/cloudgovsi/production/settings
2. Under **Variables and Secrets**, click **Add**, choose **Secret**, and add each one:

| Name | Where to get it |
|---|---|
| `ANTHROPIC_API_KEY` | https://console.anthropic.com/settings/keys |
| `SUPABASE_SERVICE_ROLE_KEY` | https://supabase.com/dashboard/project/dnaevwrtftxgdgnhiyqf/settings/api-keys → Secret key (used only by the morning run) |
| `SAM_API_KEY` | Optional. https://sam.gov/profile/details → Public API Key. Without it, scans read the public sam.gov search. |

3. Click **Deploy**.

## 3. Supabase sign-in

1. Open https://supabase.com/dashboard/project/dnaevwrtftxgdgnhiyqf/settings/jwt. Click **Create standby key**, choose **RSA (RS256)**, then **Rotate keys**.
2. Open https://supabase.com/dashboard/project/dnaevwrtftxgdgnhiyqf/auth/url-configuration
   - Site URL: `https://cloudgovsi.com/app/`
   - Redirect URLs: add `https://cloudgovsi.com/app/` and `https://www.cloudgovsi.com/app/`
   - Click **Save**.

## 4. Email: bid notices in, alerts out

1. Open https://dash.cloudflare.com/?to=/:account/cloudgovsi.com/email/routing/overview and click **Enable Email Routing**, then **Add records and enable**.
2. Open https://dash.cloudflare.com/?to=/:account/cloudgovsi.com/email/routing/routes
   - **Destination addresses** → **Add destination address** → `kmelie@cloudonesoftware.com`. Click the link in the email Cloudflare sends. Alerts can only go to verified addresses.
   - **Custom addresses** → **Create address** → `bids` → Action **Send to a Worker** → `cloudgovsi` → **Save**.
3. Point your bid notices at `bids@cloudgovsi.com`. Either change the notification email in each vendor account, or keep your address and forward their mail there:
   - Public Purchase: mail from `publicpurchase.com`
   - IonWave agencies, such as KU eBids: mail from `kuebids@customer.ionwave.net`

CloudGovSI accepts mail only from Public Purchase, IonWave, `kmelie@cloudonesoftware.com` or `kennethmelie@gmail.com`, and only when it passes SPF or DKIM. It never replies. Alerts are sent from `alerts@cloudgovsi.com`.

## 5. Sign in

1. Open https://cloudgovsi.com/app/
2. Enter `kmelie@cloudonesoftware.com` or `kennethmelie@gmail.com`. Both are invited as owners.
3. Click the link in the email.
4. Open **Alerts & integrations** and click **Send a test alert**.

## 6. Connect Claude through MCP (optional)

1. In CloudGovSI, open **Alerts & integrations**, type a key name such as `Claude desktop`, and click **Create API key**. Copy it; it is shown once.
2. Open https://claude.ai/settings/connectors and click **Add custom connector**.
3. Name: `CloudGovSI`. URL: `https://cloudgovsi.com/mcp`. Header `Authorization`, value `Bearer ` followed by the key.

## Invite a teammate

Open https://supabase.com/dashboard/project/dnaevwrtftxgdgnhiyqf/editor, table `workspace_invites`, **Insert row**:

| email | workspace_id | role |
|---|---|---|
| their email | `6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001` | `editor` or `viewer` |
