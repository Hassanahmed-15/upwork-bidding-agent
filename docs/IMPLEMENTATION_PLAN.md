# Implementation plan and status

## Starting point
The workspace was empty (greenfield). Findings from the initial investigation:

- **Hardware:** Apple M4, 16 GB unified memory, macOS 15.7. Node 25 and Homebrew were installed; Docker Desktop was installed but not running.
- **Upwork MCP:** `https://mcp.upwork.com/mcp` returns `401` with OAuth protected-resource metadata. The authorisation server supports `authorization_code` + PKCE (S256), public clients (`token_endpoint_auth_method: none`), dynamic client registration (`/register` returned 201) and client ID metadata documents. A standard MCP OAuth client works with no Upwork API key.
- **Models (ollama.com, Dec 2026):** `qwen3-coder:30b` is 19 GB and `glm-4.7-flash` is 19 GB at Q4. Neither fits a 16 GB Mac, so the default is `qwen3.5:9b` (6.6 GB) and the lighter coder option is `qwen2.5-coder:7b` (4.7 GB).
- **Portfolio:** the default portfolio descriptions come from each site's own title and meta description. `newvarioum.com` exposed none, so it's seeded with a neutral entry to edit in Settings.

## Phases

| Phase | Scope | Status |
|---|---|---|
| 1 | Monorepo, shared domain package, Supabase schema/RLS/RPCs/storage, dashboard + auth | ✅ done, tested |
| 2 | Local agent service, Ollama client (structured JSON + repair), model config + health, agent API with token auth and rate limiting, heartbeats, offline queueing | ✅ done, tested |
| 3 | Upwork MCP OAuth client, tool inspection, discovery, manual import fallback, preferences/filters, launchd + in-process scheduling, Job/Client Analyst, weighted scoring | ✅ done. Live MCP discovery needs your `upwork:login`. |
| 4 | Approval workflow (DB-enforced), Website Planner, Demo Builder (isolated sandboxed workspaces, content + components + imagery), GitHub | ✅ done. GitHub push needs a token. |
| 5 | Cloudflare Pages deploy + URL verification + limit handling, Playwright QA, screenshots, build logs, fix loop | ✅ done. Cloudflare deploy needs a token. |
| 6 | Proposal Writer + style enforcement, portfolio matching, Telegram, full dashboard | ✅ done. Telegram needs a bot token. |
| 7 | End-to-end verification, docs | ✅ see the verification log |

## Required accounts (all free)
| Account | Used for | Manual step |
|---|---|---|
| Supabase | Postgres, Auth, Storage | create project, run migrations, create user |
| Cloudflare | dashboard hosting + demo hosting | `wrangler login`, API token (Pages: Edit) |
| GitHub | one repo per demo | fine-grained token |
| Upwork | MCP job discovery | `upwork:login` in your browser |
| Telegram | notifications | create a bot with @BotFather |
| Pexels (optional) | better stock photos | free API key |

## Upwork policy review (December 2026)
- **Searches are user-directed only.** The scheduled times are reminders, enforced in the API (403) and in the agent. This follows API & MCP Terms §4.1, which allows only *specific, user-directed* tasks and no continuous monitoring, and the bots policy's warning against background polling.
- **No AI scoring or ranking (§5.9).** Jobs are listed in Upwork's order and filtered only by your settings; analysis runs only on jobs you pick, and produces a factual brief with no score or recommendation.
- **Retention.** Client details (data about another Upwork user) are cleared after 24 hours (§8.5); all MCP outputs and analyses after at most 30 days (§8.6). Your proposals are kept (§8.6: *"Your own notes and proposal text are not … MCP outputs"*).
- **No sharing (§8.6, §8.2(c)).** Telegram gets no job details; public demos use invented brand names and never reuse post text.
- **Read-only MCP access.** A hard allowlist means the agent can only call `find_jobs`, `list_accounts`, `search_help_center` and `get_tool_help`; write tools (submit proposals, messages, offers) are blocked in code.
- **§9.7 AI disclosure:** demo footers say "AI-assisted concept demo", and proposal drafts end with "(AI-assisted draft, reviewed and sent by me.)" (on by default, toggle in Settings).
- **§5.11 testimonials:** demo testimonials are labelled "Sample testimonials for this concept demo".
- **§9.4 privacy notice:** a public page at `/privacy/` covering data categories, purposes, retention, recipients, AI use and rights.
- **§10.6 audit log:** every Upwork tool call is appended to `<AGENT_DATA_DIR>/mcp-audit.jsonl` (time, agent, scope, tool, parameter names; no values).
- **Unchanged and compliant:** no auto-submission of proposals or Connects, no scraping, AI drafts are always reviewed and sent by you, no freelancer contact details in demos or proposals, personal use only.
- Verified against the official *Upwork API & MCP Terms of Use* PDF (downloaded December 2026). Re-check [upwork.com/legal](https://www.upwork.com/legal) when Upwork announces updates (§1.3).

### Upwork Support response (ticket #55978502, December 2026)
Support confirmed that MCP supports *"freelancer job searches, filtering or summarizing results using customer-provided criteria, and proposal drafting with the customer's review and explicit confirmation before submission."* That covers this tool's core features: searches you start, filtering and briefs based on your criteria, and drafts you submit yourself. Support stated it cannot interpret the API & MCP Terms or approve individual workflows, so local AI processing, retention periods, AI labelling and concept demos were neither confirmed nor rejected. They were designed against the Terms text above.

Support also noted:
- MCP authorization has **no read-only scopes**. The stored OAuth token therefore carries write permissions, even though this tool's allowlist never uses them. Keep it in the Keychain, keep Upwork's per-tool write confirmation on "always ask", and run `upwork:logout` when the tool isn't in use.
- Custom clients aren't guaranteed, and whitelisting or custom callback URLs aren't supported. This client uses standard dynamic registration with a loopback callback and needs neither. If MCP access ever stops working, **Import job** still works.

## Known limitations (honest)
- **Upwork job search depends on your account's MCP tools.** Upwork describes the server around hiring workflows: searching talent, posting and managing jobs. If no freelancer job-search tool is exposed, automatic discovery reports that clearly and you use **Import job**. Everything after import is identical.
- **Demo quality is bounded by local model size.** A 9B model writes good copy and simple interactive components; complex widgets sometimes need repair or fall back to static blocks (this is logged). On a 32 GB+ Mac, set the *Website coder* role to `qwen3-coder:30b`.
- **Other stacks are prototyped in Next.js.** Jobs that require WordPress, Shopify, Wix or Webflow get a Next.js prototype; the plan and proposal state this.
- **The sandbox allows network access.** Builds can reach the network because npm needs it. File-system and Keychain access are blocked, and generated code is statically restricted.
- **AI content review is advisory.** Only *critical* issues trigger fixes, to avoid churn.
- **Not live-tested here:** realtime updates and Supabase Storage signed URLs need a real Supabase project. They are implemented with the standard supabase-js APIs.

## Verification log
See below; updated after each run.
