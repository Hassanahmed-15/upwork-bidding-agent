# Architecture

A personal, approval-gated Upwork bidding pipeline that costs $0/month on free tiers.

```
                    ┌──────────────────────── Cloud (free tiers) ────────────────────────┐
  Browser ──HTTPS──▶│ Cloudflare Pages: static Next.js dashboard  ──supabase-js (RLS)──▶ │ Supabase
  (you)             │                    /api/* Pages Functions (Hono) ──service role──▶ │ Postgres + Auth
                    │                        ▲ agent token (SHA-256 lookup + rate limit)  │ + Storage
                    └────────────────────────┼────────────────────────────────────────────┘
                                             │ HTTPS only, outbound from the Mac
  ┌──────────────────────── MacBook (launchd) ┼──────────────────────────────────────────────┐
  │ uba-agent daemon ── heartbeat (30s) / claim tasks / report results                        │
  │   ├─ Ollama (127.0.0.1 only)      job analyst · client analyst · planner · coder · QA · writer
  │   ├─ Upwork MCP client (OAuth)    https://mcp.upwork.com/mcp (official)                   │
  │   ├─ Demo Builder                 ~/UpworkDemos/<slug>  (sandbox-exec, scrubbed env)      │
  │   ├─ Playwright QA                local preview + deployed URL, screenshots               │
  │   ├─ GitHub REST + git            one private repo per demo (GIT_ASKPASS)                 │
  │   ├─ wrangler → Cloudflare Pages  one Pages project per demo                              │
  │   └─ Telegram Bot API             notifications                                           │
  │ launchd: com.uba.agent (KeepAlive) · com.uba.agent.search (reminders, StartCalendarInterval)│
  └───────────────────────────────────────────────────────────────────────────────────────────┘
```

## Repository layout

| Path | What it is |
|---|---|
| `packages/shared` | Domain logic shared by every component: job state machine, preference schema and defaults, filters, LLM output schemas, agent API contract (zod), schedule/timezone maths, proposal style rules, portfolio matching. |
| `supabase/migrations` | Schema, state-machine trigger, RPCs, RLS, storage bucket. |
| `supabase/tests` | Applies all migrations to real Postgres (PGlite) and tests RLS, transitions, the approval gate, task leasing and token auth. |
| `apps/dashboard` | Next.js 16 static export (Tailwind 4) + `functions/api/[[route]].ts` (agent API on Pages Functions, implemented in `server/agent-api.ts`). |
| `apps/agent` | Local Node.js service and CLI (`src/cli.ts`). |
| `templates/demo-nextjs` | The demo site template (Next.js static export, Tailwind, lucide). |

## Key design decisions

**Static dashboard + Pages Functions instead of a Next.js server.** The dashboard is a static export, so hosting is free and fast. All of its data access goes through supabase-js with the signed-in user's JWT, protected by RLS. The agent API runs as a Pages Function (Hono), about 305 KB gzipped, well within the Workers free plan. The service-role key exists only as a Cloudflare secret.

**The agent never talks to Postgres directly.** It holds an agent token (`uba_` followed by 64 hex characters) created in Settings, and only its SHA-256 is stored. Each request is authenticated by hash lookup and rate-limited per token per minute inside one RPC. Every handler then scopes queries to that token's user. The agent cannot queue demo builds or mark proposals submitted (the API returns 403).

**The state machine is enforced in the database.** `job_status_transitions` plus a trigger reject invalid transitions from any client. Every change is written to `job_status_history` with the actor (user, agent or system) and the reason. The TypeScript copy in `packages/shared/src/statuses.ts` is tested to be identical.

```
DISCOVERED → ANALYSING → AWAITING_DEMO_APPROVAL ──(user approves)──▶ DEMO_QUEUED → BUILDING → DEPLOYING → TESTING
     │            │   ↘ SHORTLISTED (save for later / borderline)                       ▲            │        │
     │            └──▶ ARCHIVED (hidden by your filters; restorable)                     └── FIXING ◀──┴────────┘
     └──▶ ARCHIVED                                                                      TESTING → WRITING_PROPOSAL → READY_FOR_REVIEW
REJECTED (user) · FAILED (with reason; retry from the right stage) · SUBMITTED (user, after submitting on Upwork)
```

**Approval gate.** Only the `approve_job` RPC, called with your session, moves a job to `DEMO_QUEUED` and enqueues `build_demo`. The agent re-checks that an approval record exists before building. Proposals are drafts: nothing submits to Upwork or spends Connects.

**Task queue with leases.** The dashboard and agent enqueue tasks in `agent_tasks`, deduplicated by key. The agent claims them with `FOR UPDATE SKIP LOCKED` and holds a lease that it extends while working. If the Mac sleeps or crashes, the lease expires and the task is re-queued, or failed once `max_attempts` is reached. While the Mac is offline, tasks simply wait.

**Scheduling and Upwork compliance.** Upwork's API & MCP Terms reportedly allow searches only as a *specific, user-directed task* and exclude continuous monitoring. So searches run only when you start them: the dashboard RPC marks them `trigger: manual` and the CLI marks them `trigger: cli`. Both the agent API (HTTP 403) and the agent refuse anything else. Your times (stored in `Asia/Karachi`) drive **reminders** instead: launchd `StartCalendarInterval` plus an in-daemon backstop send a Telegram and dashboard reminder, deduplicated through `last_run_at`.

**Data retention (30 days).** `purge_expired_upwork_data` redacts the description, budget, client stats, raw MCP data and analyses of jobs older than 30 days, and clears related logs and notifications. Your proposals and demos are kept, as are the Upwork job id and URL, which stay as references to prevent re-imports. It runs daily via `pg_cron` when available, on every dashboard session, and every 6 hours from the agent.

**Upwork via the official MCP server only.** The agent is an MCP client built on the official TypeScript SDK. It uses OAuth 2.1 with PKCE and dynamic client registration; the server advertises public clients, so no API key is needed. Tokens are stored in the macOS Keychain. Discovery inspects the tools your account actually exposes and only calls a search tool whose schema it can satisfy. If none exists, it says so and you use **Import job**. Nothing is scraped.

**No AI scoring or ranking (API & MCP Terms §5.9).** §5.9 prohibits an Agent from *"independently selecting, ranking, scoring, or recommending among … postings … using criteria the Agent itself determines."* So search results are listed in Upwork's order. The only filters applied are the ones *you* set (keywords, budget, client rating, countries and so on), which §5.9(a) explicitly allows, and a job is hidden only when known data contradicts one of them. The agent analyses a job only after you choose it, and the result is a factual brief and demo plan with no score, fit verdict or recommendation.

**Data about other Upwork users (§8.5) and sharing (§8.6).**
- Client details and raw MCP payloads are cleared 24 hours after discovery, and all job content after 30 days. Purges run hourly through `pg_cron`, on each dashboard load, and from the agent.
- Telegram messages carry no job details, only a dashboard link.
- Public demos use an invented brand name. Names and verbatim sentences from the post are removed deterministically, and the workspace state (which contains the plan) is never committed.

## Demo Builder: why a hybrid generator

Local 7–9B models are unreliable at writing a whole multi-page app in one go, so generation is split:

1. **The Website Planner** produces a validated plan: brand, palette, font style, 1–5 pages, sections, up to 2 key interactions, image queries and acceptance checks. Your edited requirements from the approval screen take priority.
2. **The Content Writer** writes each page as JSON validated with zod. Code then enforces valid links, icon names, image keys and section kinds, and strips placeholder text.
3. **Rendering** uses the template's block library: hero (3 variants), features/services (2), about, gallery with lightbox, testimonials, pricing with toggle, FAQ accordion, CTA, contact/form with validation and a success state, stats, team, menu with tabs, listing with filter and search, dashboard, and timeline. The palette, font pairing and layout variants come from the plan, so demos don't look alike.
4. **The Website Coder** writes bespoke interactive components such as a booking widget or price calculator. The code is validated before it ever runs: imports are limited to `react` and `lucide-react`, and network, storage, eval, process and globals are forbidden. It is then compiled. On a compile or runtime error it is repaired with the error text, up to two times, and otherwise dropped so its section falls back to a static block.
5. **Imagery** comes from Pexels (free key) or Openverse (no key, CC licences filtered for commercial use). Images are downloaded into the demo, credited on `/credits`, and replaced by generated gradient art when nothing is found.

If a job requires another platform (WordPress, Shopify, Wix, Webflow), the demo is a Next.js visual prototype. The planner records this in `stack_reason` and the proposal says so honestly.

## Isolation and security

- **Workspaces.** Each demo has its own directory, `node_modules` and git repo under `~/UpworkDemos/<slug>`. That path must be outside this repo (enforced at startup) and is realpath-checked before every command.
- **Sandbox.** `npm install --ignore-scripts` and `next build` run under `sandbox-exec`:
  - **Blocked:** reading or writing anything in your home folder except the workspace and the npm cache, Keychain access, and writes to system or Homebrew paths.
  - **Allowed:** network, which npm needs.
  - **Environment:** scrubbed. PATH contains only node, npm and npx, and HOME and TMPDIR are inside the workspace. This was verified with escape probes: reading the repo, reading dotfiles, writing to the Desktop and Keychain lookups are all denied.
- **Secret scan.** Before every commit and deploy, all files including `out/` are scanned for the agent's actual secret values and common token patterns, and `.env*` files are refused. A hit blocks publishing.
- **Untrusted input.** Job posts are wrapped in delimiters and stripped of tag look-alikes and bidi controls. Every prompt carries injection rules, and the model is never given tools or file access.
- **Ollama.** `OLLAMA_HOST` must be a loopback address. The dashboard never reaches the Mac; all traffic is outbound HTTPS from the agent.
- **Logs.** All logs pass through a redactor covering known secret values, GitHub, agent and Telegram tokens, and JWTs.

## Free-tier budget

| Service | Free allowance | Usage pattern |
|---|---|---|
| Cloudflare Pages | 500 deploys/month, 20k files and 25 MiB per file | 1–4 deploys per approved demo. Local pre-deploy QA avoids wasted deploys. Limit checked before building (default cap 400). |
| Pages Functions (Workers) | 100k requests/day | ~3k–9k per day: polling backs off to 60s when idle, heartbeat every 30s |
| Supabase | 500 MB DB, 1 GB storage, 50k MAU | text rows plus JPEG screenshots (~100–300 KB each) |
| GitHub | unlimited private repos | one per demo |
| Ollama, Playwright | local | uses the Mac's CPU, GPU and RAM |
| Openverse / Pexels | free | images are downloaded once per demo |
| Telegram Bot API | free | — |

When a limit is reached, the job fails with an explicit "limit reached" reason in the dashboard. No paid alternative is ever used.
