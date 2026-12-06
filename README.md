# Upwork Bidding Agent

A personal, **$0/month** AI system that searches Upwork when you ask, analyses the jobs **you pick**, and, **only after you approve**, builds a custom demo website. It pushes the code to GitHub, deploys the demo to Cloudflare Pages, tests it with Playwright, fixes what it can and drafts a tailored proposal. You review everything in a dashboard and submit on Upwork yourself.

> **Upwork compliance:** it never submits proposals or spends Connects, never scrapes, only searches when you start it, and removes Upwork job data after 30 days (Upwork's retention limit).
>
> **It never submits proposals or spends Connects.** Demo builds start only when you click **Approve**, and the database refuses every other path.

```
Upwork MCP ─▶ search (you start it) ─▶ your filters ─▶ you pick a job ─▶ brief + demo plan ─▶ AWAITING DEMO APPROVAL ─(you)─▶ build ─▶ GitHub
                                                                                            │
     you submit on Upwork ◀── READY FOR REVIEW ◀── proposal ◀── QA + fix loop ◀── Cloudflare Pages
```

| Component | Tech | Where |
|---|---|---|
| Dashboard | Next.js 16 (static export), Tailwind 4, supabase-js | Cloudflare Pages |
| Agent API | Hono on Cloudflare Pages Functions | Cloudflare Pages |
| Database / auth / storage | Supabase Postgres + RLS, Auth, Storage | Supabase free tier |
| Local agent | Node.js + TypeScript, launchd | your MacBook |
| AI | Ollama, default `qwen3.5:9b`, configurable per role | your MacBook |
| Upwork | official MCP server `mcp.upwork.com/mcp` (OAuth) | — |
| QA | Playwright (Chromium) | your MacBook |
| Notifications | Telegram Bot API | — |

## Quick start

```bash
npm install
npm test                                         # 63 tests, no accounts required
npm run dev:dashboard                            # http://localhost:3000 (shows "Setup required" until Supabase is set)
npm run agent -- doctor                          # integration status on this Mac
npm run agent -- local:run --job apps/agent/examples/sample-job.json --approve   # full pipeline, local test mode
```

Production setup: **[SETUP.md](SETUP.md)**. Design and security: **[ARCHITECTURE.md](ARCHITECTURE.md)**. Tests and the end-to-end checklist: **[docs/TESTING.md](docs/TESTING.md)**. Phase plan and status: **[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)**.

## Workflow

1. **Discovery.** You start each search (*Run search now* or `search:now`), and it runs through the official Upwork MCP tools your account exposes. At 09:00, 14:00 and 21:00 Asia/Karachi (editable) you get a reminder; searches never run on a timer, because Upwork's API & MCP Terms only allow user-directed searches. You can also use **Import job** with a URL and description, which works whatever tools are available.
2. **Filters.** Your exclusions are applied deterministically: keywords, countries, budget, rating, hires, competition, age, job type and experience level. Only *known* data can exclude a job.
3. **Analysis of the jobs you pick.** Results appear in Upwork's order, filtered only by your own settings. The agent never scores, ranks or recommends jobs (Upwork API & MCP Terms §5.9). Click **Analyse this job** (or import a job) to get a factual brief: what the client wants, pages and features, effort, risks, missing information, a suggested bid, and a demo plan.
4. **Approval.** Review the analysis and plan, edit the demo requirements, then **Approve**, **Reject** or **Save for later**.
5. **Demo Builder.** An isolated workspace and repo are created and the plan is turned into copy, imagery and bespoke interactive components. The build runs sandboxed, then goes through local QA, GitHub and a Cloudflare Pages deploy. The URL is reported only after it has been verified.
6. **QA.** Playwright tests every page at desktop, tablet and mobile sizes, plus navigation, buttons, forms, links, images, console errors, network failures, overflow and placeholder text. An AI content review is added on top. Failures go through a bounded fix, rebuild, redeploy and retest loop.
7. **Proposal.** The draft is short and human. It leads with the demo, includes only relevant portfolio links, has no em dashes and ends with a question, and comes with a suggested bid and timeline.
8. **You** edit, copy, click **Open Upwork job**, submit it yourself and then click **Mark as submitted**.

## Repository

```
packages/shared/        domain logic: state machine, filters, schemas, API contract
supabase/migrations/    schema, state-machine trigger, RPCs, RLS, storage
supabase/tests/         migrations + RLS + RPC tests on real Postgres (PGlite)
apps/dashboard/         Next.js dashboard + functions/ (agent API)
apps/agent/             local agent service + CLI
templates/demo-nextjs/  demo site template (blocks, theming, interactions)
```
