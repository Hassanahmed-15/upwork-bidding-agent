/**
 * Map job objects returned by Upwork MCP tools (shape not fixed by us) into
 * NormalizedJob. Only values actually present are mapped; anything missing stays
 * null. The original object is preserved in source_data.
 */
import { extractUpworkJobId, NormalizedJobSchema, parseProposalRange, type ClientInfo, type NormalizedJob } from '@uba/shared';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Case-insensitive key lookup on an object. */
function getKey(o: Obj, key: string): unknown {
  if (key in o) return o[key];
  const lower = key.toLowerCase();
  for (const k of Object.keys(o)) if (k.toLowerCase() === lower) return o[k];
  return undefined;
}

/** Resolve "a.b.c" paths, trying each candidate in order. */
export function pick(o: unknown, paths: string[]): unknown {
  for (const path of paths) {
    let cur: unknown = o;
    for (const part of path.split('.')) {
      if (!isObj(cur)) {
        cur = undefined;
        break;
      }
      cur = getKey(cur, part);
    }
    if (cur !== undefined && cur !== null && cur !== '') return cur;
  }
  return undefined;
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const cleaned = v.replace(/[$,\s]/g, '');
    if (/^-?\d+(\.\d+)?$/.test(cleaned)) return Number(cleaned);
  }
  if (isObj(v)) return num(pick(v, ['amount', 'value', 'rawValue', 'displayValue']));
  return null;
}
function int(v: unknown): number | null {
  const n = num(v);
  return n == null ? null : Math.round(n);
}
function str(v: unknown): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number') return String(v);
  return null;
}
function bool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.toUpperCase();
    if (['VERIFIED', 'TRUE', 'YES'].includes(s)) return true;
    if (['NOT_VERIFIED', 'UNVERIFIED', 'FALSE', 'NO'].includes(s)) return false;
  }
  return null;
}
function isoDate(v: unknown): string | null {
  if (typeof v === 'number') {
    const d = new Date(v > 1e12 ? v : v * 1000);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof v === 'string') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function jobType(o: Obj): NormalizedJob['job_type'] {
  const t = str(pick(o, ['jobType', 'job_type', 'type', 'engagementType', 'contractType', 'paymentType']))?.toUpperCase() ?? '';
  if (t.includes('HOUR')) return 'hourly';
  if (t.includes('FIX')) return 'fixed';
  if (pick(o, ['hourlyBudgetMin', 'hourlyBudgetMax', 'hourlyBudget', 'hourly_min', 'hourlyRate'])) return 'hourly';
  if (pick(o, ['fixedPrice', 'fixed_budget', 'amount', 'budget'])) return 'fixed';
  return 'unknown';
}

function experience(o: Obj): NormalizedJob['experience_level'] {
  const v = pick(o, ['experienceLevel', 'experience_level', 'contractorTier', 'tier']);
  const s = (str(v) ?? '').toUpperCase();
  if (s.includes('ENTRY') || s === '1') return 'entry';
  if (s.includes('INTERMEDIATE') || s.includes('MID') || s === '2') return 'intermediate';
  if (s.includes('EXPERT') || s === '3') return 'expert';
  return null;
}

function skills(o: Obj): string[] {
  const raw = pick(o, ['skills', 'requiredSkills', 'skillNames', 'ontologySkills', 'attrs', 'tags']);
  if (!Array.isArray(raw)) return [];
  const out = raw
    .map((s) => (typeof s === 'string' ? s : isObj(s) ? str(pick(s, ['prettyName', 'prefLabel', 'name', 'label', 'skill'])) : null))
    .filter((s): s is string => !!s);
  return [...new Set(out)].slice(0, 50);
}

function client(o: Obj): ClientInfo {
  const c = (pick(o, ['client', 'buyer', 'clientInfo', 'company', 'owner']) as Obj | undefined) ?? {};
  const src = isObj(c) ? c : {};
  const both = (paths: string[]) => pick(src, paths) ?? pick(o, paths.map((p) => `client_${p}`).concat(paths.map((p) => `client${p[0]!.toUpperCase()}${p.slice(1)}`)));
  const info: ClientInfo = {};
  const country = str(both(['location.country', 'country', 'countryName']));
  if (country) info.country = country;
  const city = str(both(['location.city', 'city']));
  if (city) info.city = city;
  const rating = num(both(['totalFeedback', 'feedbackScore', 'rating', 'score', 'stats.score', 'avgFeedback']));
  if (rating != null && rating >= 0 && rating <= 5) info.rating = Math.round(rating * 100) / 100;
  const reviews = int(both(['totalReviews', 'total_reviews', 'feedbackCount', 'reviewsCount', 'reviews']));
  if (reviews != null && reviews >= 0) info.reviews_count = reviews;
  const spent = num(both(['totalSpent', 'total_spent', 'spent', 'totalCharges', 'stats.totalCharges']));
  if (spent != null && spent >= 0) info.total_spent = spent;
  const hires = int(both(['totalHires', 'hires', 'stats.totalHires', 'totalJobsWithHires']));
  if (hires != null && hires >= 0) info.total_hires = hires;
  const posted = int(both(['totalPostedJobs', 'total_posted_jobs', 'postedJobs', 'jobsPosted', 'totalJobsPosted', 'stats.totalPostedJobs']));
  if (posted != null && posted >= 0) info.jobs_posted = posted;
  const hireRate = num(both(['hireRate', 'hire_rate']));
  if (hireRate != null) info.hire_rate = hireRate <= 1 ? Math.round(hireRate * 100) : Math.min(100, Math.round(hireRate));
  const openJobs = int(both(['openJobs', 'activeJobs']));
  if (openJobs != null && openJobs >= 0) info.open_jobs = openJobs;
  const verified = bool(both(['paymentVerificationStatus', 'paymentVerified', 'isPaymentMethodVerified', 'verificationStatus', 'verification_status']));
  if (verified != null) info.payment_verified = verified;
  const since = str(both(['memberSince', 'createdDateTime', 'joinedAt']));
  if (since) info.member_since = since;
  const avgRate = num(both(['avgHourlyRatePaid', 'averageHourlyRate', 'avgHourlyJobsRate']));
  if (avgRate != null && avgRate >= 0) info.avg_hourly_rate_paid = avgRate;
  const size = str(both(['companySize', 'size']));
  if (size) info.company_size = size;
  const industry = str(both(['industry']));
  if (industry) info.industry = industry;
  const name = str(both(['companyName', 'name']));
  if (name) info.name = name;
  return info;
}

export function looksLikeJob(o: unknown): o is Obj {
  if (!isObj(o)) return false;
  const hasTitle = !!str(pick(o, ['title', 'jobTitle', 'name']));
  const hasJobSignal = !!pick(o, ['description', 'snippet', 'ciphertext', 'jobUrl', 'url', 'budget', 'amount', 'jobType', 'skills', 'createdDateTime', 'publishedDateTime']);
  return hasTitle && hasJobSignal;
}

export function normaliseUpworkJob(o: Obj): NormalizedJob | null {
  const title = str(pick(o, ['title', 'jobTitle', 'name']));
  if (!title) return null;
  const rawId = str(pick(o, ['ciphertext', 'cipherText', 'jobCiphertext', 'id', 'jobId', 'uid', 'key']));
  const urlRaw = str(pick(o, ['url', 'jobUrl', 'link', 'href', 'publicUrl']));
  const upworkId = extractUpworkJobId(rawId) ?? extractUpworkJobId(urlRaw);
  // Prefer the clean canonical URL (Upwork adds tracking parameters to MCP links).
  const url = upworkId ? `https://www.upwork.com/jobs/${upworkId}` : urlRaw && /^https?:\/\//.test(urlRaw) ? urlRaw : null;
  const type = jobType(o);
  const fixed = type === 'fixed' ? num(pick(o, ['fixedPrice', 'fixed_budget', 'amount', 'budget.amount', 'budget'])) : null;
  // Upwork MCP gives hourly budgets as a string like "15.00–35.00/hr".
  const rateRange = type === 'hourly' ? str(pick(o, ['budget']))?.match(/([\d.,]+)\s*[–-]\s*([\d.,]+)/) : null;
  const hMin = type === 'hourly' ? num(pick(o, ['hourlyBudgetMin', 'hourlyBudget.min', 'hourly_min', 'hourlyRate.min'])) ?? (rateRange ? num(rateRange[1]) : null) : null;
  const hMax = type === 'hourly' ? num(pick(o, ['hourlyBudgetMax', 'hourlyBudget.max', 'hourly_max', 'hourlyRate.max'])) ?? (rateRange ? num(rateRange[2]) : null) : null;
  const proposalsText = str(pick(o, ['proposalsTier', 'proposals_tier', 'proposals', 'totalApplicantsText', 'applicants']));
  const proposalsNum = int(pick(o, ['totalApplicants', 'proposalCount', 'numberOfProposals']));
  const range = proposalsNum != null ? { min: proposalsNum, max: proposalsNum } : parseProposalRange(proposalsText);

  const candidate = {
    upwork_job_id: upworkId ?? (rawId && rawId.length <= 64 ? rawId : null),
    url,
    title: title.slice(0, 500),
    description: (str(pick(o, ['description', 'description_snippet', 'snippet', 'content', 'body'])) ?? '').slice(0, 50000),
    job_type: type,
    fixed_budget: fixed,
    hourly_min: hMin,
    hourly_max: hMax,
    currency: str(pick(o, ['amount.currency', 'budget.currency', 'currency'])) ?? 'USD',
    experience_level: experience(o),
    skills: skills(o),
    category: str(pick(o, ['category', 'occupation.prefLabel', 'subcategory', 'categoryName'])),
    duration: str(pick(o, ['duration', 'durationLabel', 'engagementDuration.label'])),
    workload: str(pick(o, ['workload', 'engagement'])),
    client: client(o),
    proposals_text: proposalsText ?? (proposalsNum != null ? String(proposalsNum) : null),
    proposals_min: range.min,
    proposals_max: range.max,
    interviewing_count: int(pick(o, ['job_activity.total_invited_to_interview', 'job_activity.totalInvitedToInterview', 'activityStat.jobActivity.totalInvitedToInterview', 'jobActivity.totalInvitedToInterview', 'totalInvitedToInterview', 'totalInterviewed', 'interviewing', 'interviewingCount', 'clientActivity.totalInterviewed', 'job_activity.invited_to_interview', 'job_activity.interviewing'])),
    invites_sent: int(pick(o, ['job_activity.invites_sent', 'job_activity.invitesSent', 'activityStat.jobActivity.invitesSent', 'jobActivity.invitesSent', 'invitesSent', 'clientActivity.invitesSent'])),
    posted_at: isoDate(pick(o, ['publishedDateTime', 'published_date', 'createdDateTime', 'created_date', 'postedOn', 'postedAt', 'createdAt', 'date_created', 'publishTime'])),
    source: 'upwork_mcp' as const,
    source_data: o,
  };
  const parsed = NormalizedJobSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/** Find job-like objects anywhere in an MCP tool result (structuredContent or JSON text). */
/** Parsed roots of an MCP tool result (structuredContent and JSON text blocks). */
export function toolResultRoots(result: unknown): unknown[] {
  const roots: unknown[] = [];
  if (isObj(result)) {
    if (result.structuredContent) roots.push(result.structuredContent);
    if (Array.isArray(result.content)) {
      for (const c of result.content) {
        if (isObj(c) && c.type === 'text' && typeof c.text === 'string') {
          try {
            roots.push(JSON.parse(c.text));
          } catch {
            /* plain text */
          }
        }
      }
    }
  }
  return roots;
}

/** First value of `key` found anywhere in a tool result (breadth-first, bounded depth). */
export function findInToolResult(result: unknown, key: string, maxDepth = 6): unknown {
  let level: unknown[] = toolResultRoots(result);
  for (let d = 0; d <= maxDepth && level.length; d++) {
    const next: unknown[] = [];
    for (const v of level) {
      if (Array.isArray(v)) next.push(...v);
      else if (isObj(v)) {
        if (key in v && v[key] !== undefined && v[key] !== null) return v[key];
        next.push(...Object.values(v));
      }
    }
    level = next;
  }
  return undefined;
}

export function extractJobsFromToolResult(result: unknown): Obj[] {
  const roots: unknown[] = [];
  if (isObj(result)) {
    if (result.structuredContent) roots.push(result.structuredContent);
    if (Array.isArray(result.content)) {
      for (const c of result.content) {
        if (isObj(c) && c.type === 'text' && typeof c.text === 'string') {
          try {
            roots.push(JSON.parse(c.text));
          } catch {
            /* plain text, not JSON */
          }
        }
      }
    }
  }
  const found: Obj[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || seen.has(v)) return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    if (!isObj(v)) return;
    seen.add(v);
    if (looksLikeJob(v)) {
      found.push(v);
      return;
    }
    // GraphQL edges: { node: {...} }
    for (const val of Object.values(v)) walk(val, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  return found;
}
