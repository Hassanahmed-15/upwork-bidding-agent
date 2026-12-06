/**
 * Job discovery through the official Upwork MCP server.
 * The tool set depends on the connected account, so we inspect what's available
 * and only call a tool whose input schema we can satisfy. If no job-search tool
 * exists, discovery reports that clearly and the manual import flow is used.
 */
import type { NormalizedJob, Preferences } from '@uba/shared';
import { logger } from '../core/log';
import type { McpToolInfo, UpworkSession } from './mcp';
import { extractJobsFromToolResult, normaliseUpworkJob } from './normalize';

const log = logger('discovery');

type JsonSchema = { type?: string | string[]; properties?: Record<string, JsonSchema>; required?: string[]; enum?: unknown[]; items?: JsonSchema; description?: string };

const QUERY_KEYS = ['query', 'q', 'keywords', 'keyword', 'search', 'searchQuery', 'searchTerm', 'term', 'text', 'searchExpression', 'title'];
const LIMIT_KEYS = ['limit', 'first', 'count', 'pageSize', 'page_size', 'perPage', 'per_page', 'size', 'maxResults', 'max_results'];

export interface SearchToolPlan {
  tool: McpToolInfo;
  /** 'flat': {query, limit}; 'action': Upwork's {action, org_uid, params:{...}} style. */
  style: 'flat' | 'action';
  queryKey: string;
  limitKey: string | null;
  extra: (prefs: Preferences) => Record<string, unknown>;
}

/** Params schema of an action-style tool branch, e.g. find_jobs {action:'search'}. */
function actionParams(tool: McpToolInfo, action: string): Record<string, JsonSchema> | null {
  const schema = tool.inputSchema as JsonSchema & { allOf?: { if?: { properties?: { action?: { const?: string } } }; then?: { properties?: { params?: JsonSchema } } }[] };
  const actionEnum = (schema.properties?.action as JsonSchema | undefined)?.enum ?? [];
  if (!actionEnum.includes(action)) return null;
  const branch = (schema.allOf ?? []).find((b) => b.if?.properties?.action?.const === action);
  return (branch?.then?.properties?.params?.properties as Record<string, JsonSchema> | undefined) ?? null;
}

/**
 * Translate YOUR preferences into the search tool's own filter parameters, so Upwork does
 * the filtering with criteria you specified (API & MCP Terms §5.9(a)). Only parameters the
 * tool declares are sent.
 */
export function userFilterParams(prefs: Preferences, props: Record<string, JsonSchema>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const has = (k: string) => k in props;
  if (has('job_type') && prefs.job_type_preference !== 'any') out.job_type = prefs.job_type_preference;
  if (has('budget_min') && prefs.min_budget != null) out.budget_min = prefs.min_budget;
  if (has('budget_max') && prefs.max_budget != null) out.budget_max = prefs.max_budget;
  if (has('rate_min') && prefs.min_hourly_rate != null) out.rate_min = prefs.min_hourly_rate;
  if (has('client_hires_min') && prefs.min_client_hires != null) out.client_hires_min = prefs.min_client_hires;
  if (has('proposals_max') && prefs.max_proposals != null) out.proposals_max = prefs.max_proposals;
  if (has('verified_payment_only') && prefs.require_payment_verified) out.verified_payment_only = true;
  if (has('experience_level') && prefs.experience_levels.length === 1) {
    out.experience_level = { entry: 'entry_level', intermediate: 'intermediate', expert: 'expert' }[prefs.experience_levels[0]!];
  }
  if (has('sort')) out.sort = 'recency';
  return out;
}

function propsOf(tool: McpToolInfo): Record<string, JsonSchema> {
  return ((tool.inputSchema as JsonSchema).properties ?? {}) as Record<string, JsonSchema>;
}

function findKey(props: Record<string, JsonSchema>, candidates: string[]): string | null {
  const lower = new Map(Object.keys(props).map((k) => [k.toLowerCase(), k]));
  for (const c of candidates) {
    const hit = lower.get(c.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

/** Score tools by how likely they search job postings visible to a freelancer. */
export function rankSearchTools(tools: McpToolInfo[]): McpToolInfo[] {
  const score = (t: McpToolInfo) => {
    const n = t.name.toLowerCase();
    const d = t.description.toLowerCase();
    let s = 0;
    if (/search|find|list|browse|feed|recommend/.test(n)) s += 2;
    if (/job|opening|posting|project|marketplace|work/.test(n)) s += 3;
    if (/(search|find|browse).{0,40}(jobs|job postings|openings|projects)/.test(d)) s += 3;
    if (/talent|freelancer|contractor|candidate|proposal|invite|message|contract|offer|attachment|account|post_job|create|update|delete|close/.test(n)) s -= 6;
    return s;
  };
  return tools.map((t) => ({ t, s: score(t) })).filter((x) => x.s >= 4).sort((a, b) => b.s - a.s).map((x) => x.t);
}

export function planSearch(tools: McpToolInfo[]): { plan: SearchToolPlan | null; reason: string } {
  const ranked = rankSearchTools(tools);
  if (!ranked.length) {
    return { plan: null, reason: `No job-search tool is available to this Upwork account (tools: ${tools.map((t) => t.name).join(', ') || 'none'}). Use "Import job" in the dashboard.` };
  }
  for (const tool of ranked) {
    const searchParams = actionParams(tool, 'search');
    if (searchParams && 'query' in searchParams) {
      return {
        plan: { tool, style: 'action', queryKey: 'query', limitKey: 'limit' in searchParams ? 'limit' : null, extra: (prefs) => userFilterParams(prefs, searchParams) },
        reason: `Using MCP tool "${tool.name}" (searches only when you start them; your filters applied by Upwork)`,
      };
    }
    const props = propsOf(tool);
    const required = (tool.inputSchema as JsonSchema).required ?? [];
    const queryKey = findKey(props, QUERY_KEYS);
    if (!queryKey) continue;
    const limitKey = findKey(props, LIMIT_KEYS);
    const known = new Set([queryKey, limitKey].filter(Boolean) as string[]);
    const unsatisfied = required.filter((r) => !known.has(r));
    if (unsatisfied.length) {
      log.info(`Skipping ${tool.name}: cannot satisfy required params ${unsatisfied.join(', ')}`);
      continue;
    }
    const extra = (prefs: Preferences) => {
      const out: Record<string, unknown> = {};
      const jt = findKey(props, ['jobType', 'job_type', 'contractType']);
      const jtSchema = jt ? props[jt] : undefined;
      if (jt && prefs.job_type_preference !== 'any' && jtSchema?.enum) {
        const match = jtSchema.enum.find((e) => String(e).toLowerCase().includes(prefs.job_type_preference === 'fixed' ? 'fix' : 'hour'));
        if (match !== undefined) out[jt] = match;
      }
      const sort = findKey(props, ['sort', 'sortBy', 'orderBy', 'order']);
      const sortSchema = sort ? props[sort] : undefined;
      if (sort && sortSchema?.enum) {
        const recent = sortSchema.enum.find((e) => /recen|newest|date|created|posted/i.test(String(e)));
        if (recent !== undefined) out[sort] = recent;
      }
      return out;
    };
    return { plan: { tool, style: 'flat', queryKey, limitKey, extra }, reason: `Using MCP tool "${tool.name}"` };
  }
  return { plan: null, reason: `Found possible search tools (${ranked.map((t) => t.name).join(', ')}) but none accept a keyword query we can supply.` };
}

export interface DiscoveryResult {
  jobs: NormalizedJob[];
  toolUsed: string | null;
  note: string;
  errors: string[];
}

export async function discoverJobs(session: UpworkSession, prefs: Preferences): Promise<DiscoveryResult> {
  const { plan, reason } = planSearch(session.tools);
  if (!plan) return { jobs: [], toolUsed: null, note: reason, errors: [] };

  const max = prefs.usage_limits.max_jobs_per_search;
  const keywords = prefs.search_keywords.length ? prefs.search_keywords : prefs.skills.slice(0, 3);
  const perQuery = Math.max(5, Math.ceil(max / Math.max(1, keywords.length)));
  const byKey = new Map<string, NormalizedJob>();
  const errors: string[] = [];

  const orgUid = plan.style === 'action' ? await talentOrgUid(session) : null;
  if (plan.style === 'action' && !orgUid) return { jobs: [], toolUsed: null, note: 'Could not find your freelancer (TALENT) account via list_accounts.', errors: [] };

  for (const kw of keywords) {
    if (byKey.size >= max) break;
    let args: Record<string, unknown>;
    if (plan.style === 'action') {
      args = { action: 'search', org_uid: orgUid, params: { query: kw, ...plan.extra(prefs), ...(plan.limitKey ? { limit: Math.min(10, perQuery) } : {}) } };
    } else {
      args = { [plan.queryKey]: kw, ...plan.extra(prefs) };
      if (plan.limitKey) {
        const limitSchema = propsOf(plan.tool)[plan.limitKey];
        args[plan.limitKey] = limitSchema?.type === 'string' ? String(perQuery) : perQuery;
      }
    }
    try {
      const result = await session.callTool(plan.tool.name, args);
      const raw = extractJobsFromToolResult(result);
      let added = 0;
      for (const r of raw) {
        const job = normaliseUpworkJob(r);
        if (!job) continue;
        const key = job.upwork_job_id ?? job.url ?? job.title;
        if (!byKey.has(key)) {
          byKey.set(key, job);
          added++;
        }
        if (byKey.size >= max) break;
      }
      log.info(`Keyword "${kw}": ${raw.length} results, ${added} new`);
    } catch (err) {
      errors.push(`"${kw}": ${(err as Error).message}`);
    }
  }
  return { jobs: [...byKey.values()], toolUsed: plan.tool.name, note: reason, errors };
}

/** Your freelancer account id (role TALENT) from the read-only list_accounts tool. */
export async function talentOrgUid(session: UpworkSession): Promise<string | null> {
  const cached = (session as unknown as { _orgUid?: string })._orgUid;
  if (cached) return cached;
  if (!session.tools.some((t) => t.name === 'upwork__list_accounts')) return null;
  const res = (await session.callTool('upwork__list_accounts', {})) as { structuredContent?: unknown; content?: { type: string; text?: string }[] };
  let data: { accounts?: { org_uid?: string; role?: string }[] } | undefined;
  try {
    data = (res.structuredContent ?? JSON.parse(res.content?.find((c) => c.type === 'text')?.text ?? '{}')) as typeof data;
  } catch {
    return null;
  }
  const uid = data?.accounts?.find((a) => a.role === 'TALENT')?.org_uid ?? null;
  if (uid) (session as unknown as { _orgUid?: string })._orgUid = uid;
  return uid;
}

/** Try to fetch one job's details by id/URL if the account has such a tool. */
export async function fetchJobDetails(session: UpworkSession, idOrUrl: string): Promise<NormalizedJob | null> {
  const finder = session.tools.find((t) => actionParams(t, 'get') && actionParams(t, 'search'));
  if (finder) {
    const orgUid = await talentOrgUid(session);
    if (!orgUid) return null;
    const result = await session.callTool(finder.name, { action: 'get', org_uid: orgUid, params: { id: idOrUrl } });
    const raw = extractJobsFromToolResult(result);
    return raw.length ? normaliseUpworkJob(raw[0]!) : null;
  }
  const tool = session.tools.find((t) => /job/i.test(t.name) && /(get|detail|fetch|read|view)/i.test(t.name) && !/proposal|contract|talent/i.test(t.name));
  if (!tool) return null;
  const props = propsOf(tool);
  const key = findKey(props, ['id', 'jobId', 'job_id', 'ciphertext', 'url', 'jobUrl', 'job_url']);
  if (!key) return null;
  const result = await session.callTool(tool.name, { [key]: idOrUrl });
  const raw = extractJobsFromToolResult(result);
  return raw.length ? normaliseUpworkJob(raw[0]!) : null;
}
