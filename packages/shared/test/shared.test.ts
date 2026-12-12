import { describe, expect, it } from 'vitest';
import {
  AI_PRESET,
  applyPreferenceFilters,
  canonicalJobUrl,
  canTransition,
  DEFAULT_PORTFOLIO,
  DEFAULT_PREFERENCES,
  enforceProposalStyle,
  extractUpworkJobId,
  isRunDue,
  matchPortfolio,
  nextOccurrence,
  parseProposalRange,
  PreferencesSchema,
  removeDashes,
  toLocalCalendarIntervals,
  type NormalizedJob,
} from '../src';

const baseJob: NormalizedJob = {
  upwork_job_id: '~01abc123def4567890',
  url: 'https://www.upwork.com/jobs/~01abc123def4567890',
  title: 'Next.js landing page for a dental clinic',
  description: 'We need a responsive Next.js and Tailwind CSS website with a booking form.',
  job_type: 'fixed',
  fixed_budget: 800,
  hourly_min: null,
  hourly_max: null,
  currency: 'USD',
  experience_level: 'intermediate',
  skills: ['Next.js', 'Tailwind CSS', 'React'],
  category: 'Web Development',
  duration: null,
  workload: null,
  client: { country: 'United States', rating: 4.8, total_hires: 12, total_spent: 15000, payment_verified: true },
  proposals_text: '5 to 10',
  proposals_min: 5,
  proposals_max: 10,
  interviewing_count: 0,
  invites_sent: null,
  posted_at: new Date().toISOString(),
  source: 'upwork_mcp',
};

describe('state machine', () => {
  it('allows the approved pipeline and blocks skipping approval', () => {
    expect(canTransition('AWAITING_DEMO_APPROVAL', 'DEMO_QUEUED')).toBe(true);
    expect(canTransition('SHORTLISTED', 'DEMO_QUEUED')).toBe(false);
    expect(canTransition('ANALYSING', 'BUILDING')).toBe(false);
    expect(canTransition('DISCOVERED', 'BUILDING')).toBe(false);
    expect(canTransition('TESTING', 'READY_FOR_REVIEW')).toBe(false);
  });
});

describe('job URLs', () => {
  it('extracts ids and canonicalises the many Upwork URL shapes', () => {
    const urls = [
      'https://www.upwork.com/jobs/Next-js-landing-page_~01abc123def4567890/?referrer_url_path=find-work-home',
      'https://www.upwork.com/freelance-jobs/apply/Next-js-landing-page_~01ABC123DEF4567890/',
      'https://upwork.com/jobs/~01abc123def4567890',
    ];
    for (const u of urls) {
      expect(extractUpworkJobId(u)).toBe('~01abc123def4567890');
      expect(canonicalJobUrl(u)).toBe('https://www.upwork.com/jobs/~01abc123def4567890');
    }
    expect(canonicalJobUrl('https://Example.com/a/b/?x=1#y')).toBe('https://example.com/a/b');
    expect(canonicalJobUrl('javascript:alert(1)')).toBeNull();
  });

  it('parses proposal ranges', () => {
    expect(parseProposalRange('Less than 5')).toEqual({ min: 0, max: 4 });
    expect(parseProposalRange('20 to 50')).toEqual({ min: 20, max: 50 });
    expect(parseProposalRange('50+')).toEqual({ min: 50, max: null });
    expect(parseProposalRange(undefined)).toEqual({ min: null, max: null });
  });
});

describe('preference filters', () => {
  const prefs = PreferencesSchema.parse({
    ...DEFAULT_PREFERENCES,
    filter_jobs: true,
    require_any_keywords: [],
    exclude_keywords: ['wordpress'],
    excluded_countries: ['Nowhereland'],
    min_budget: 300,
    min_client_rating: 4,
    max_proposals: 20,
  });

  it('shows every job when filtering is off, but still lists the reasons', () => {
    const r = applyPreferenceFilters({ ...baseJob, description: 'Fix my WordPress theme', fixed_budget: 100 }, { ...prefs, filter_jobs: false });
    expect(r.excluded).toBe(false);
    expect(r.violations.length).toBeGreaterThan(0);
    expect(DEFAULT_PREFERENCES.filter_jobs).toBe(false);
  });

  it('passes a matching job', () => {
    const r = applyPreferenceFilters(baseJob, prefs);
    expect(r.excluded).toBe(false);
    expect(r.violations).toEqual([]);
  });

  it('excludes on known violations', () => {
    const r = applyPreferenceFilters({ ...baseJob, description: 'Fix my WordPress theme', fixed_budget: 100 }, prefs);
    expect(r.excluded).toBe(true);
    expect(r.violations.join(' ')).toMatch(/wordpress/);
    expect(r.violations.join(' ')).toMatch(/below minimum/);
  });

  it('never excludes because data is missing', () => {
    const r = applyPreferenceFilters(
      { ...baseJob, fixed_budget: null, client: {}, proposals_min: null, posted_at: null, experience_level: null },
      { ...prefs, experience_levels: ['expert'] },
    );
    expect(r.excluded).toBe(false);
    expect(r.unknowns.length).toBeGreaterThanOrEqual(4);
  });

  it('does not match excluded keywords inside other words', () => {
    const r = applyPreferenceFilters({ ...baseJob, description: 'A website for an app developer' }, { ...prefs, exclude_keywords: ['app'] });
    expect(r.violations).toHaveLength(1);
    const r2 = applyPreferenceFilters({ ...baseJob, title: 'Happy clinic', description: 'appointments' }, { ...prefs, exclude_keywords: ['app'] });
    expect(r2.violations).toHaveLength(0);
  });

  it('excludes client countries by name or ISO code', () => {
    const p2 = { ...prefs, excluded_countries: ['India', 'Pakistan'] };
    expect(applyPreferenceFilters({ ...baseJob, client: { country: 'India' } }, p2).excluded).toBe(true);
    expect(applyPreferenceFilters({ ...baseJob, client: { country: 'PK' } }, p2).excluded).toBe(true);
    expect(applyPreferenceFilters({ ...baseJob, client: { country: 'pakistan ' } }, p2).excluded).toBe(true);
    expect(applyPreferenceFilters({ ...baseJob, client: { country: 'Germany' } }, p2).excluded).toBe(false);
  });

  it('AI preset: hides jobs that mention no AI term, keeps AI jobs on any platform', () => {
    const ai = { ...prefs, require_any_keywords: AI_PRESET.require_any_keywords };
    expect(applyPreferenceFilters({ ...baseJob, title: 'Business website', description: 'Five page site for a dental clinic' }, ai).excluded).toBe(true);
    expect(applyPreferenceFilters({ ...baseJob, title: 'AI chatbot for my Shopify store', description: 'Answer customer questions with GPT' }, ai).excluded).toBe(false);
    expect(applyPreferenceFilters({ ...baseJob, title: 'Voice agent for bookings', description: 'Clone my voice with ElevenLabs' }, ai).excluded).toBe(false);
    expect(applyPreferenceFilters({ ...baseJob, title: 'Thai restaurant menu', description: 'update the menu page' }, ai).excluded).toBe(true); // 'ai' inside a word doesn't count
  });

  it('hides jobs where the client is already interviewing', () => {
    const r = applyPreferenceFilters({ ...baseJob, interviewing_count: 2 }, prefs);
    expect(r.excluded).toBe(true);
    expect(r.violations.join(' ')).toMatch(/interviewing 2 freelancers/);
    expect(applyPreferenceFilters({ ...baseJob, interviewing_count: 0 }, prefs).excluded).toBe(false);
    const unknown = applyPreferenceFilters({ ...baseJob, interviewing_count: null }, prefs);
    expect(unknown.excluded).toBe(false);
    expect(unknown.unknowns).toContain('Interview count not available');
    expect(applyPreferenceFilters({ ...baseJob, interviewing_count: 2 }, { ...prefs, exclude_if_interviewing: false }).excluded).toBe(false);
  });
});

describe('schedule', () => {
  it('computes the next 9:00 Asia/Karachi run in UTC (UTC+5)', () => {
    const now = new Date('2026-12-07T02:00:00Z'); // 07:00 in Karachi
    expect(nextOccurrence('09:00', 'Asia/Karachi', now).toISOString()).toBe('2026-12-07T04:00:00.000Z');
    expect(nextOccurrence('21:00', 'Asia/Karachi', now).toISOString()).toBe('2026-12-07T16:00:00.000Z');
  });

  it('is due within the grace window after a missed run, and not twice', () => {
    const s = { time_of_day: '09:00', timezone: 'Asia/Karachi', enabled: true };
    const at1030 = new Date('2026-12-07T05:30:00Z');
    expect(isRunDue(s, null, at1030)).toBe(true);
    expect(isRunDue(s, new Date('2026-12-07T04:00:30Z'), at1030)).toBe(false);
    expect(isRunDue(s, null, new Date('2026-12-07T12:00:00Z'))).toBe(false); // 17:00, beyond grace
    expect(isRunDue({ ...s, enabled: false }, null, at1030)).toBe(false);
  });

  it('converts to the Mac local timezone for launchd', () => {
    const now = new Date('2026-12-07T00:00:00Z');
    const local = toLocalCalendarIntervals(
      [
        { time_of_day: '09:00', timezone: 'Asia/Karachi', enabled: true },
        { time_of_day: '21:00', timezone: 'Asia/Karachi', enabled: true },
      ],
      'Europe/London',
      now,
    );
    expect(local).toEqual([
      { Hour: 4, Minute: 0 },
      { Hour: 16, Minute: 0 },
    ]);
  });
});

describe('proposal style', () => {
  it('removes em dashes, generic openers and headings, and applies contractions', () => {
    const draft = `Dear Hiring Manager,\n\n## About me\nI am a developer — I have built 20 sites. I have experience with Next.js.\n\nDo you have a logo?`;
    const r = enforceProposalStyle(draft);
    expect(r.text).not.toMatch(/[—–]/);
    expect(r.text).not.toMatch(/Dear Hiring Manager/);
    expect(r.text).not.toMatch(/^##/m);
    expect(r.text).toMatch(/I'm a developer, I've built 20 sites/);
    expect(r.text).toMatch(/I have experience/);
    expect(r.warnings).not.toContain('Does not end with a question');
  });

  it('keeps numeric ranges readable', () => {
    expect(removeDashes('5–7 days')).toBe('5-7 days');
  });

  it('warns when there is no closing question', () => {
    expect(enforceProposalStyle('Here is the demo.').warnings).toContain('Does not end with a question');
  });
});

describe('portfolio matching', () => {
  it('picks relevant links only', () => {
    const restaurant = matchPortfolio(DEFAULT_PORTFOLIO, 'Website for our Thai restaurant with an online menu');
    expect(restaurant[0]?.item.url).toBe('https://tomtom-eats.vercel.app/');
    const law = matchPortfolio(DEFAULT_PORTFOLIO, 'Modern website for a small law firm of attorneys');
    expect(law.map((m) => m.item.url)).toContain('https://13alawchambers.com');
    expect(matchPortfolio(DEFAULT_PORTFOLIO, 'Python data scraping script')).toEqual([]);
    // Tech stack alone never makes a project relevant.
    expect(matchPortfolio(DEFAULT_PORTFOLIO, 'Need a Next.js and React developer')).toEqual([]);
    // A Wix job does match the Wix projects.
    expect(matchPortfolio(DEFAULT_PORTFOLIO, 'Redesign our Wix Studio site').length).toBeGreaterThan(0);
  });
});
