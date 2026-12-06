'use client';

import { useState } from 'react';
import { Bot, Mail, Lock } from 'lucide-react';
import { Button, ErrorBox, Field, Input, Notice } from '@/components/ui';
import { errorMessage, supabase } from '@/lib/supabase';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'password' | 'magic'>('password');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'password') {
        const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else {
        const { error } = await supabase().auth.signInWithOtp({
          email: email.trim(),
          options: { emailRedirectTo: `${window.location.origin}/`, shouldCreateUser: false },
        });
        if (error) throw error;
        setSent(true);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex size-11 items-center justify-center rounded-xl bg-brand text-brand-fg shadow-card">
            <Bot className="size-5" />
          </div>
          <h1 className="text-xl font-semibold text-fg">Sign in to Bidding Agent</h1>
          <p className="mt-1 text-sm text-muted">Your personal Upwork operations dashboard</p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-6 shadow-card">
          <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-surface-2 p-1 text-sm">
            {(['password', 'magic'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  setError(null);
                  setSent(false);
                }}
                className={`rounded-md py-1.5 font-medium transition ${mode === m ? 'bg-surface text-fg shadow-card' : 'text-muted hover:text-fg'}`}
              >
                {m === 'password' ? 'Password' : 'Magic link'}
              </button>
            ))}
          </div>

          {sent ? (
            <Notice tone="success" title="Check your inbox" icon={<Mail className="size-4" />}>
              We sent a sign-in link to {email}. Open it on this device.
            </Notice>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <Field label="Email">
                <Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
              </Field>
              {mode === 'password' && (
                <Field label="Password">
                  <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
              )}
              <ErrorBox error={error} />
              <Button type="submit" variant="primary" className="w-full" loading={loading} icon={mode === 'password' ? <Lock className="size-4" /> : <Mail className="size-4" />}>
                {mode === 'password' ? 'Sign in' : 'Send magic link'}
              </Button>
            </form>
          )}
        </div>
        <p className="mt-6 text-center text-xs text-muted">
          This is a single-user tool. Create your user in Supabase (Authentication → Users), then disable public sign-ups.
        </p>
        <p className="mt-2 text-center text-xs">
          <a href="/privacy/" className="text-muted underline hover:text-fg">Privacy notice</a>
        </p>
      </div>
    </div>
  );
}
