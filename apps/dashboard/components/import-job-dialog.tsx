'use client';

import { useState } from 'react';
import { canonicalJobUrl, extractUpworkJobId, isUpworkUrl } from '@uba/shared';
import { Button, Dialog, ErrorBox, Field, Input, Select, TagInput, Textarea } from './ui';
import { useToast } from './toast';
import { rpc } from '@/lib/supabase';

/**
 * Manual import fallback for when MCP discovery is unavailable, or for a specific job.
 * Paste what you see on Upwork; the agent enriches it via MCP if it can, then analyses it.
 */
export function ImportJobDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported?: (id: string) => void }) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [jobType, setJobType] = useState<'unknown' | 'fixed' | 'hourly'>('unknown');
  const [fixed, setFixed] = useState('');
  const [hMin, setHMin] = useState('');
  const [hMax, setHMax] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [country, setCountry] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const urlError = url && !isUpworkUrl(url) ? 'Must be an upwork.com job link' : null;

  function reset() {
    setUrl('');
    setTitle('');
    setDescription('');
    setJobType('unknown');
    setFixed('');
    setHMin('');
    setHMax('');
    setSkills([]);
    setCountry('');
    setError(null);
  }

  const num = (v: string) => (v.trim() === '' ? null : Number(v));

  async function submit() {
    setError(null);
    if (!title.trim()) return setError('Title is required');
    if (urlError) return setError(urlError);
    for (const v of [fixed, hMin, hMax]) if (v && !(Number(v) >= 0)) return setError('Budget values must be positive numbers');
    setSaving(true);
    try {
      const trimmedUrl = url.trim() || null;
      const id = await rpc<string>('import_manual_job', {
        p_url: trimmedUrl ? (trimmedUrl.startsWith('http://') ? trimmedUrl.replace('http://', 'https://') : trimmedUrl) : null,
        p_title: title.trim(),
        p_description: description,
        p_job_type: jobType,
        p_fixed_budget: jobType === 'fixed' ? num(fixed) : null,
        p_hourly_min: jobType === 'hourly' ? num(hMin) : null,
        p_hourly_max: jobType === 'hourly' ? num(hMax) : null,
        p_skills: skills,
        p_client_country: country.trim() || null,
        p_upwork_job_id: extractUpworkJobId(trimmedUrl),
        p_canonical_url: canonicalJobUrl(trimmedUrl),
      });
      toast.success('Job imported', 'Queued for analysis by the local agent.');
      reset();
      onImported?.(id);
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/already in your list/i.test(msg) ? 'This job is already in your list (matched by Upwork job ID or URL).' : msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="Import a job manually"
      description="Paste details from the Upwork job page. Only enter what the post actually shows; leave the rest blank."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            Import and analyse
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Upwork job URL" error={urlError} hint="Used for de-duplication and the Open on Upwork button" className="sm:col-span-2">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.upwork.com/jobs/~01..." />
        </Field>
        <Field label="Title" className="sm:col-span-2">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} />
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Textarea rows={8} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Paste the full job description" />
        </Field>
        <Field label="Job type">
          <Select value={jobType} onChange={(e) => setJobType(e.target.value as typeof jobType)}>
            <option value="unknown">Not stated</option>
            <option value="fixed">Fixed price</option>
            <option value="hourly">Hourly</option>
          </Select>
        </Field>
        {jobType === 'fixed' && (
          <Field label="Fixed budget (USD)">
            <Input inputMode="decimal" value={fixed} onChange={(e) => setFixed(e.target.value)} />
          </Field>
        )}
        {jobType === 'hourly' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Min $/hr">
              <Input inputMode="decimal" value={hMin} onChange={(e) => setHMin(e.target.value)} />
            </Field>
            <Field label="Max $/hr">
              <Input inputMode="decimal" value={hMax} onChange={(e) => setHMax(e.target.value)} />
            </Field>
          </div>
        )}
        {jobType === 'unknown' && <div />}
        <Field label="Skills listed">
          <TagInput value={skills} onChange={setSkills} placeholder="React, Next.js…" />
        </Field>
        <Field label="Client country">
          <Input value={country} onChange={(e) => setCountry(e.target.value)} />
        </Field>
      </div>
      <ErrorBox error={error} className="mt-4" />
    </Dialog>
  );
}
