# Setup

Everything here runs on free tiers. Expect about 45 minutes for the first setup. Steps marked 🔐 need you to sign in yourself; the agent cannot do them for you.

**Prerequisites:** macOS on Apple Silicon, Node.js 20.11 or later (tested on 25), Homebrew, git.

```bash
git clone <this repo> upwork && cd upwork
npm install
npm test            # shared + agent + API + database tests (no accounts needed)
```

---

## 1. Supabase (database and auth) 🔐

1. Create a free project at <https://supabase.com/dashboard>.
2. **Apply the migrations.** Choose one option:
   - **SQL Editor:** open each file in `supabase/migrations/` in name order (`…0001_schema.sql` through `…0007_no_scoring_client_24h.sql`), paste it and click **Run**.
   - **CLI:**
     ```bash
     npx supabase login
     npx supabase init    # answer "N" to overwriting; keeps supabase/migrations
     npx supabase link --project-ref <your-project-ref>
     npx supabase db push
     ```
3. **Create your user.** Go to **Authentication → Users → Add user**, enter an email and password, and tick *Auto confirm*. A trigger creates your preferences and the default 09:00, 14:00 and 21:00 Asia/Karachi search *reminders*.
4. **Lock sign-ups.** Under **Authentication → Sign In / Providers**, turn off *Allow new users to sign up*. This is a single-user tool.
5. **Set the URLs.** Under **Authentication → URL Configuration**:
   - Set **Site URL** to your dashboard URL (step 2), for example `https://upwork-bidding-dashboard.pages.dev`.
   - Add both `https://upwork-bidding-dashboard.pages.dev/**` and `http://localhost:3000/**` as redirect URLs. They're needed for magic links.
6. **Note your keys** from **Project Settings → API Keys**:
   - Project URL
   - **anon / publishable** key (safe for the browser)
   - **service_role / secret** key. This goes only into Cloudflare secrets, never into the browser or the Mac.

## 2. Dashboard on Cloudflare Pages 🔐

```bash
cd apps/dashboard
cp .env.example .env.local      # set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY
npx wrangler login              # browser sign-in to your free Cloudflare account
npx wrangler pages project create upwork-bidding-dashboard --production-branch main
npx wrangler pages secret put SUPABASE_URL --project-name upwork-bidding-dashboard
npx wrangler pages secret put SUPABASE_SERVICE_ROLE_KEY --project-name upwork-bidding-dashboard
npm run deploy                  # next build (static) + upload out/ and functions/
curl https://upwork-bidding-dashboard.pages.dev/api/health   # {"ok":true,...}
```

To use a different project name, set `CF_PAGES_PROJECT` for `npm run deploy` and change `name` in `wrangler.toml`.

**Local development:**
```bash
npm run dev            # UI at http://localhost:3000
npm run preview        # UI + /api functions at http://localhost:8788
```
`npm run preview` needs `.dev.vars`; copy it from `.dev.vars.example`.

Once deployed, sign in and open **Settings**:
- **Notifications:** set *Dashboard URL*, which is used for links in Telegram messages.
- **Agent tokens:** click *Create token* and copy `DASHBOARD_URL` and `AGENT_TOKEN`. The token is shown only once.

## 3. Ollama (local models)

```bash
brew install ollama
brew services start ollama          # starts at login, listens on 127.0.0.1:11434 only
ollama pull qwen3.5:9b              # 6.6 GB, recommended default for a 16 GB M-series Mac
npm run agent -- models:recommend   # hardware-based recommendation for this Mac
```

**Model guidance for this MacBook** (Apple M4, 16 GB unified memory):

| Model | Size (Q4) | Fits 16 GB? | Use |
|---|---|---|---|
| `qwen3.5:9b` | 6.6 GB | ✅ comfortable with a 16k context | **Default for every role** |
| `qwen2.5-coder:7b` | 4.7 GB | ✅ | Lighter alternative for the *Website coder* role |
| `qwen2.5-coder:14b` | 9.0 GB | ⚠️ tight, close other apps | Better coder if you have headroom |
| `qwen3-coder:30b` | 19 GB | ❌ | Needs 32 GB or more |
| `glm-4.7-flash` | 19 GB | ❌ | Needs 24–32 GB or more |

Models are configured in **Settings → AI models**: one default plus optional per-role overrides. Nothing is hardcoded.

## 4. Local agent

```bash
cd apps/agent
cp .env.example .env                 # set DASHBOARD_URL
npm run agent -- secrets:set AGENT_TOKEN       # stored in the macOS Keychain
npx playwright install chromium      # browser for QA
npm run agent -- doctor              # shows every integration's status
```

### 4a. Upwork MCP 🔐
```bash
npm run agent -- upwork:login        # opens upwork.com in your browser; approve access
npm run agent -- upwork:tools        # lists the tools your account can use
```
- This uses the official server at `https://mcp.upwork.com/mcp`, with OAuth 2.1, PKCE and dynamic client registration. The redirect goes to `127.0.0.1:53682`, and tokens are stored in the Keychain and refreshed automatically.
- If your account has no job-search tool, `doctor` and the dashboard say so. Use **Jobs → Import job** (paste the URL and description) instead; imported jobs go through the same analysis pipeline. The agent never scrapes Upwork.

### 4b. GitHub 🔐
1. Create a fine-grained token at <https://github.com/settings/personal-access-tokens/new>.
2. Give it access to **All repositories**, with permissions **Administration: Read and write** (to create repos) and **Contents: Read and write** (to push).
3. Store it:
   ```bash
   npm run agent -- secrets:set GITHUB_TOKEN
   ```
Demo repos are private by default (`GITHUB_REPO_PRIVATE=true`).

### 4c. Cloudflare Pages for demos 🔐
1. Go to <https://dash.cloudflare.com/profile/api-tokens> and create a token with **Account → Cloudflare Pages → Edit**.
2. Copy your **Account ID** from the dashboard sidebar into `.env` as `CLOUDFLARE_ACCOUNT_ID`.
3. Store the token:
   ```bash
   npm run agent -- secrets:set CLOUDFLARE_API_TOKEN
   ```
Each demo becomes `https://demo-<slug>.pages.dev`. The free plan allows 500 deployments a month; the agent stops at the limit set in Settings (default 400) and shows the reason in the dashboard.

### 4d. Telegram 🔐
1. In Telegram, message **@BotFather** and send `/newbot`. Copy the token, then run:
   ```bash
   npm run agent -- secrets:set TELEGRAM_BOT_TOKEN
   ```
2. Send any message to your new bot.
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `message.chat.id`.
4. In **Dashboard → Settings → Notifications**, paste the chat id, enable Telegram and choose which events notify you.

### 4e. Run in the background (launchd)
```bash
npm run agent -- launchd:install     # starts now, at every login, restarts on crash
npm run agent -- launchd:status
tail -f ~/Library/Logs/uba-agent/agent.log
```
- The daemon writes a second job, `com.uba.agent.search`, from your dashboard reminder times (converted from Asia/Karachi to the Mac's local zone). At those times you get a **reminder**; searches only run when you click *Run search now* or run `npm run agent -- search:now`, because Upwork's API & MCP Terms only allow user-directed searches.
- While the Mac is off, approvals and searches you start queue in the cloud and run when it reconnects. The dashboard shows the agent as offline once heartbeats stop for 2 minutes.
- To stop everything: `npm run agent -- launchd:uninstall`.

### Optional
- **Better photos:** set `PEXELS_API_KEY` (free key from pexels.com/api). Without it, CC-licensed photos come from Openverse.
- **Workspace location:** demo workspaces live in `~/UpworkDemos` by default (`DEMO_WORKSPACES_DIR`, which must be outside this repo).

---

## What needs your manual action

| Integration | Your action | Then |
|---|---|---|
| Supabase | create the project, run the SQL, create a user | fully automatic |
| Cloudflare (dashboard) | `wrangler login`, set 2 secrets, deploy | automatic |
| Agent token | create it in Settings, store it in the Keychain | automatic |
| Upwork MCP | `upwork:login` in your browser | tokens auto-refresh. Re-login if Upwork revokes them. |
| GitHub, Cloudflare (demos), Telegram | create the tokens | automatic |
| **Each demo** | **click Approve in the dashboard** | build, deploy, QA and proposal are automatic |
| **Each proposal** | **copy it, open Upwork, submit it yourself, then click Mark as submitted** | — |
