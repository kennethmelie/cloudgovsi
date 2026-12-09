# CloudGovSI setup

CloudGovSI never signs in anywhere. SAM.gov and NJSTART are read from their public search pages. Public Purchase and IonWave bids arrive through their bid-notice emails. Every result links straight to its listing.

The database is already built and holds the CloudOneSoftware profile and the first NJSTART opportunity. These steps connect the code, the hosting and the keys. Each step is a link and a few clicks.

## 1. Create the GitHub repository

1. Open https://github.com/new
2. Repository name: `cloudgovsi`
3. Choose **Private**. Leave README, .gitignore and license unticked.
4. Click **Create repository**.
5. Tell Claude "repo created". Claude pushes the code.

## 2. Switch Supabase sign-in tokens to RS256

1. Open https://supabase.com/dashboard/project/dnaevwrtftxgdgnhiyqf/settings/jwt
2. Under **JWT Signing Keys**, click **Create standby key**, choose **RSA (RS256)**, then **Rotate keys**.

## 3. Set the sign-in link address

Do this after step 4 gives you the site address.

1. Open https://supabase.com/dashboard/project/dnaevwrtftxgdgnhiyqf/auth/url-configuration
2. **Site URL**: your CloudGovSI address, for example `https://cloudgovsi.YOUR-SUBDOMAIN.workers.dev`
3. Add the same address under **Redirect URLs**. Save.

## 4. Deploy on Cloudflare from GitHub

1. Open https://dash.cloudflare.com/?to=/:account/workers-and-pages/create
2. Choose **Import a repository**, connect GitHub if asked, and pick `cloudgovsi`.
3. Build command: `npm ci`
4. Deploy command: `npx wrangler deploy`
5. Click **Save and Deploy**. Every push to `main` deploys again on its own.

Browser Rendering and Cron Triggers need the Workers Paid plan.

## 5. Add the secrets

Open the Worker: https://dash.cloudflare.com/?to=/:account/workers/services/view/cloudgovsi/production/settings
Under **Variables and Secrets**, click **Add**, choose **Secret**, and add each one:

| Name | Where to get it |
|---|---|
| `ANTHROPIC_API_KEY` | https://console.anthropic.com/settings/keys |
| `SAM_API_KEY` | Optional. Without it, scans read the public sam.gov search. With it, scans use the official API: https://sam.gov/profile/details → Public API Key |
| `SUPABASE_SERVICE_ROLE_KEY` | https://supabase.com/dashboard/project/dnaevwrtftxgdgnhiyqf/settings/api-keys → Secret key (used only by the morning scan) |

## 6. Connect Public Purchase and IonWave by email

CloudGovSI gets its own address, `bids@in.cloudonesoftware.com`, on a subdomain, so your main cloudonesoftware.com mailbox and its settings stay untouched.

1. Open https://dash.cloudflare.com/?to=/:account/:zone/email/routing/settings and pick **cloudonesoftware.com**.
2. Under **Subdomains**, click **Add subdomain**, enter `in`, and click **Add records and enable**.
3. Open https://dash.cloudflare.com/?to=/:account/:zone/email/routing/routes and click **Create address**.
4. Custom address: `bids@in.cloudonesoftware.com`
5. Action: **Send to a Worker**. Destination: `cloudgovsi`. Click **Save**.
6. Point the bid notices at CloudGovSI. For each service, either change the notification email in your vendor account to `bids@in.cloudonesoftware.com`, or keep your own address and add a mailbox rule that forwards its notices there:
   - Public Purchase: mail from `publicpurchase.com`
   - IonWave agencies, such as University of Kansas eBids: mail from `kuebids@customer.ionwave.net` (any `@customer.ionwave.net` sender is accepted)

CloudGovSI accepts mail only from Public Purchase, IonWave, or `kmelie@cloudonesoftware.com` and `kennethmelie@gmail.com`, only when it passes SPF or DKIM, and only when it is a Public Purchase or IonWave notice. Everything else is rejected. It never replies.

## 7. Turn on alerts

The morning digest and deadline reminders are emailed from `alerts@in.cloudonesoftware.com`. Cloudflare only delivers them to addresses you have verified.

1. Open https://dash.cloudflare.com/?to=/:account/:zone/email/routing/routes and pick **cloudonesoftware.com**.
2. Under **Destination addresses**, click **Add destination address**, enter `kmelie@cloudonesoftware.com`, and click the link in the email Cloudflare sends.
3. In CloudGovSI, open **Alerts & integrations**, check the alert email, add Slack or Teams webhooks if you want them, and click **Send a test alert**.

## 8. Connect Claude through MCP (optional)

1. In CloudGovSI, open **Alerts & integrations**, type a key name such as `Claude desktop`, and click **Create API key**. Copy the key; it is shown once.
2. In Claude, open https://claude.ai/settings/connectors and click **Add custom connector**.
3. Name: `CloudGovSI`. URL: your CloudGovSI address followed by `/mcp`. Add the header `Authorization` with the value `Bearer ` followed by the key.

## 9. Sign in

1. Open your CloudGovSI address.
2. Enter `kmelie@cloudonesoftware.com` or `kennethmelie@gmail.com`. Both are invited as owners.
3. Click the link in the email.

## Optional: custom domain

Worker → **Settings** → **Domains & Routes** → **Add** → **Custom domain**, then enter the domain (for example `app.cloudgovsi.com`). Update step 3 with the new address.

## Invite a teammate

Open https://supabase.com/dashboard/project/dnaevwrtftxgdgnhiyqf/editor, table `workspace_invites`, **Insert row**:

| email | workspace_id | role |
|---|---|---|
| their email | `6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001` | `editor` or `viewer` |
