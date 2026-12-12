'use client';

import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { AI_PORTFOLIO, DEFAULT_PORTFOLIO } from '@uba/shared';
import { Badge, Button, Card, Dialog, EmptyState, ErrorBox, Field, Input, Switch, TagInput, Textarea } from '../ui';
import { useToast } from '../toast';
import { usePrefs } from './prefs-context';
import { hostOf } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import type { PortfolioRow } from '@/lib/types';

type Draft = Omit<PortfolioRow, 'id' | 'sort_order'> & { id?: string };
const empty: Draft = { title: '', url: '', description: '', tags: [], active: true };

export function PortfolioTab() {
  const toast = useToast();
  const { userId, portfolioSeeded, reload: reloadPrefs } = usePrefs();
  const q = useQuery<PortfolioRow[]>(async () => unwrap(await supabase().from('portfolio_projects').select('*').order('sort_order').order('title')) as PortfolioRow[], []);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const seeding = useRef(false);

  // First visit: seed the default portfolio once (tracked by user_preferences.portfolio_seeded).
  useEffect(() => {
    if (!q.data || q.data.length || portfolioSeeded || seeding.current) return;
    seeding.current = true;
    (async () => {
      const sb = supabase();
      const { error } = await sb.from('portfolio_projects').insert(DEFAULT_PORTFOLIO.map((p, i) => ({ ...p, user_id: userId, sort_order: i })));
      if (error) {
        toast.error('Could not add default portfolio', error);
        return;
      }
      await sb.from('user_preferences').update({ portfolio_seeded: true }).eq('user_id', userId);
      toast.info('Default portfolio added', 'Edit descriptions and tags so the right links are matched to each job.');
      await Promise.all([q.reload(), reloadPrefs()]);
    })();
  }, [q.data, portfolioSeeded, userId, toast, q, reloadPrefs]);

  async function save() {
    if (!edit) return;
    if (!edit.title.trim()) return toast.error('Title is required');
    if (!/^https?:\/\//i.test(edit.url.trim())) return toast.error('URL must start with https://');
    setSaving(true);
    const sb = supabase();
    const values = { title: edit.title.trim(), url: edit.url.trim(), description: edit.description.trim(), tags: edit.tags, active: edit.active };
    const res = edit.id
      ? await sb.from('portfolio_projects').update(values).eq('id', edit.id)
      : await sb.from('portfolio_projects').insert({ ...values, user_id: userId, sort_order: (q.data?.length ?? 0) + 1 });
    setSaving(false);
    if (res.error) return toast.error('Save failed', res.error);
    setEdit(null);
    toast.success('Portfolio saved');
    void q.reload();
  }

  async function remove(id: string) {
    const { error } = await supabase().from('portfolio_projects').delete().eq('id', id);
    if (error) return toast.error('Delete failed', error);
    void q.reload();
  }

  async function toggle(row: PortfolioRow) {
    const { error } = await supabase().from('portfolio_projects').update({ active: !row.active }).eq('id', row.id);
    if (error) toast.error('Update failed', error);
    void q.reload();
  }

  async function addAiProjects() {
    const have = new Set((q.data ?? []).map((r) => r.url.replace(/\/$/, '')));
    const missing = AI_PORTFOLIO.filter((p) => !have.has(p.url.replace(/\/$/, '')));
    if (!missing.length) return toast.info('Your AI projects are already in the portfolio');
    const start = q.data?.length ?? 0;
    const { error } = await supabase().from('portfolio_projects').insert(missing.map((p, i) => ({ ...p, active: true, user_id: userId, sort_order: start + i })));
    if (error) toast.error('Could not add AI projects', error);
    else toast.success(`Added ${missing.length} AI project${missing.length === 1 ? '' : 's'}`);
    void q.reload();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">The Proposal Writer only uses links whose tags or description match the job. It never pads proposals with unrelated work.</p>
        <div className="flex gap-2">
          <Button icon={<Sparkles className="size-4" />} onClick={() => void addAiProjects()}>
            Add my AI projects
          </Button>
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEdit({ ...empty })}>
            Add project
          </Button>
        </div>
      </div>
      <ErrorBox error={q.error} />
      <Card>
        {!q.data?.length ? (
          <EmptyState title={q.loading ? 'Loading…' : 'No portfolio projects'} description="Add the sites you want the Proposal Writer to choose from." />
        ) : (
          <ul className="divide-y divide-border">
            {q.data.map((p) => (
              <li key={p.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-fg">{p.title}</span>
                    {!p.active && <Badge>inactive</Badge>}
                  </div>
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
                    {hostOf(p.url)}
                    {new URL(p.url).pathname !== '/' ? new URL(p.url).pathname : ''} <ExternalLink className="size-3" />
                  </a>
                  {p.description && <p className="mt-1 text-sm text-muted">{p.description}</p>}
                  <div className="mt-2 flex flex-wrap gap-1">
                    {p.tags.map((t) => (
                      <span key={t} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Switch checked={p.active} onChange={() => toggle(p)} />
                  <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEdit({ ...p })} aria-label="Edit" />
                  <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => remove(p.id)} aria-label="Delete" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Dialog
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.id ? 'Edit portfolio project' : 'Add portfolio project'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEdit(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={save}>
              Save
            </Button>
          </>
        }
      >
        {edit && (
          <div className="space-y-4">
            <Field label="Title">
              <Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
            </Field>
            <Field label="URL">
              <Input value={edit.url} onChange={(e) => setEdit({ ...edit, url: e.target.value })} placeholder="https://" />
            </Field>
            <Field label="Description" hint="What it is and what you built. Be accurate: proposals quote this.">
              <Textarea rows={3} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
            <Field label="Tags" hint="Industries, site types and tech used for matching (restaurant, saas, next.js…)">
              <TagInput value={edit.tags} onChange={(tags) => setEdit({ ...edit, tags })} />
            </Field>
            <Switch checked={edit.active} onChange={(active) => setEdit({ ...edit, active })} label="Active" />
          </div>
        )}
      </Dialog>
    </div>
  );
}
