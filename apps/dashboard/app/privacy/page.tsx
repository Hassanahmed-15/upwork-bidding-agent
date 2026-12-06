import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Privacy notice' };

// Upwork API & MCP Terms §9.4: a privacy notice describing data categories, purposes,
// retention, recipients, rights and the use of AI. Public (no login required).
const sections: { title: string; body: string[] }[] = [
  {
    title: 'Who this app is for',
    body: ['Bidding Agent is a personal tool operated by its owner for their own Upwork freelancer account. It has a single user and is not offered to anyone else.'],
  },
  {
    title: 'What data it processes',
    body: [
      'Upwork job postings retrieved through the official Upwork MCP server when you start a search, or that you paste in yourself: title, description, budget, skills, posting date, proposal counts and, where provided, the client\'s country, rating, spend and hiring history.',
      'Your own settings (keywords, filters, portfolio links, reminder times) and the content the app creates for you: job briefs, demo plans, demo websites, QA reports and proposal drafts.',
      'Technical data: an agent token (stored only as a SHA-256 hash), heartbeats from your Mac, and an audit log of each Upwork tool call (tool name and time, not the content).',
    ],
  },
  {
    title: 'Why',
    body: [
      'Only to help you use Upwork yourself: search and read job postings you choose, understand a specific job, prepare a demo and draft a proposal that you review and submit manually on Upwork.',
      'The app never submits proposals, sends messages or spends Connects, never scrapes Upwork, and never ranks, scores or recommends jobs. Upwork data is never used to train or improve any AI model.',
    ],
  },
  {
    title: 'How long it is kept',
    body: [
      'Client details (data about other Upwork users) and raw Upwork responses: deleted 24 hours after a job is found.',
      'All other job content and the AI job brief: deleted when no longer needed, and never kept longer than 30 days.',
      'Your own proposal text, demos and settings are kept until you delete them. Purges run automatically every hour.',
    ],
  },
  {
    title: 'Where it goes',
    body: [
      'AI processing runs locally on your Mac (Ollama); job data is not sent to any AI company.',
      'Storage and hosting: Supabase (database), Cloudflare and Vercel (dashboard hosting), GitHub (private repositories containing only the generated demo code), Cloudflare Pages (public demo sites, which contain no Upwork data and use invented brand names).',
      'Telegram notifications contain no job details, only a link back to this dashboard.',
      'Upwork data is never sold, shared with, or made available to anyone else.',
    ],
  },
  {
    title: 'AI disclosure',
    body: ['Job briefs, demo sites and proposal drafts are generated with AI assistance. Demo sites say so in their footer, and proposal drafts include a short AI-assistance note by default.'],
  },
  {
    title: 'Your rights',
    body: [
      'You can archive or reject any job, edit or delete proposals, and revoke the Upwork connection at any time (npm run agent -- upwork:logout, or from your Upwork account settings). On request, all stored Upwork data can be deleted immediately.',
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-12">
      <h1 className="text-2xl font-semibold text-fg">Privacy notice</h1>
      <p className="mt-2 text-sm text-muted">How Bidding Agent handles data, including data received from Upwork. Last updated December 2026.</p>
      <div className="mt-8 space-y-7">
        {sections.map((s) => (
          <section key={s.title}>
            <h2 className="text-base font-semibold text-fg">{s.title}</h2>
            <div className="mt-2 space-y-2 text-sm leading-relaxed text-muted">
              {s.body.map((p) => (
                <p key={p.slice(0, 40)}>{p}</p>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
