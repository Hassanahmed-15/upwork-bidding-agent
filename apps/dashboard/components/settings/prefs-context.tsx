'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { PreferencesSchema, type Preferences } from '@uba/shared';
import { Save } from 'lucide-react';
import { Button, ErrorBox } from '../ui';
import { useToast } from '../toast';
import { supabase, errorMessage } from '@/lib/supabase';
import { usePreferences } from '@/lib/hooks';

interface PrefsCtx {
  userId: string;
  draft: Preferences;
  set: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  update: (fn: (p: Preferences) => Preferences) => void;
  dirty: boolean;
  saving: boolean;
  save: () => Promise<boolean>;
  errors: Record<string, string>;
  portfolioSeeded: boolean;
  reload: () => Promise<void>;
  storedInvalid: string[];
}

const Ctx = createContext<PrefsCtx | null>(null);

export function PrefsProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const toast = useToast();
  const q = usePreferences(userId);
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (q.data && !dirty) setDraft(q.data.prefs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);

  if (q.error) return <ErrorBox error={q.error} />;
  if (!draft || !q.data) return <div className="skeleton h-64 rounded-xl" />;

  const set: PrefsCtx['set'] = (key, value) => {
    setDraft((d) => (d ? { ...d, [key]: value } : d));
    setDirty(true);
  };
  const update: PrefsCtx['update'] = (fn) => {
    setDraft((d) => (d ? fn(d) : d));
    setDirty(true);
  };

  async function save(): Promise<boolean> {
    const parsed = PreferencesSchema.safeParse(draft);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) errs[i.path.join('.')] = i.message;
      setErrors(errs);
      toast.error('Fix the highlighted fields', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      return false;
    }
    setErrors({});
    setSaving(true);
    try {
      const sb = supabase();
      const res = q.data!.exists
        ? await sb.from('user_preferences').update({ data: parsed.data }).eq('user_id', userId)
        : await sb.from('user_preferences').insert({ user_id: userId, data: parsed.data });
      if (res.error) throw res.error;
      setDirty(false);
      toast.success('Settings saved', 'The local agent picks up changes on its next sync.');
      await q.reload();
      return true;
    } catch (e) {
      toast.error('Save failed', errorMessage(e));
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <Ctx.Provider
      value={{ userId, draft, set, update, dirty, saving, save, errors, portfolioSeeded: q.data.portfolio_seeded, reload: q.reload, storedInvalid: q.data.valid ? [] : q.data.issues }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function usePrefs(): PrefsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePrefs outside PrefsProvider');
  return c;
}

export function SaveBar() {
  const { dirty, saving, save } = usePrefs();
  return (
    <div className="sticky bottom-0 z-10 -mx-5 mt-6 flex items-center justify-end gap-3 border-t border-border bg-surface/95 px-5 py-3 backdrop-blur">
      {dirty && <span className="text-xs text-warning">Unsaved changes</span>}
      <Button variant="primary" icon={<Save className="size-4" />} loading={saving} disabled={!dirty} onClick={() => void save()}>
        Save changes
      </Button>
    </div>
  );
}
