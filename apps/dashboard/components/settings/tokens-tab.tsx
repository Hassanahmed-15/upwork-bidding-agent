'use client';

import { useState } from 'react';
import { KeyRound, Plus, ShieldAlert } from 'lucide-react';
import { Badge, Button, Card, CopyButton, Dialog, EmptyState, ErrorBox, Field, Input, Notice, Table, Td, Th } from '../ui';
import { useToast } from '../toast';
import { formatDate, timeAgo } from '@/lib/format';
import { rpc, supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import type { AgentTokenRow } from '@/lib/types';

export function TokensTab() {
  const toast = useToast();
  const q = useQuery<AgentTokenRow[]>(
    async () => unwrap(await supabase().from('agent_tokens').select('id, name, token_prefix, created_at, last_used_at, revoked_at').order('created_at', { ascending: false })) as AgentTokenRow[],
    [],
  );
  const [name, setName] = useState('MacBook agent');
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<AgentTokenRow | null>(null);

  async function create() {
    setCreating(true);
    try {
      const token = await rpc<string>('create_agent_token', { p_name: name.trim() || 'MacBook agent' });
      setNewToken(token);
      void q.reload();
    } catch (e) {
      toast.error('Could not create token', e);
    } finally {
      setCreating(false);
    }
  }

  async function revoke() {
    if (!revoking) return;
    try {
      await rpc('revoke_agent_token', { p_token_id: revoking.id });
      toast.info('Token revoked', 'Any agent using it is disconnected immediately.');
      setRevoking(null);
      void q.reload();
    } catch (e) {
      toast.error('Could not revoke', e);
    }
  }

  // The agent API runs as a Cloudflare Pages Function. If the UI is hosted elsewhere (e.g. Vercel),
  // NEXT_PUBLIC_AGENT_API_URL points the agent at the Cloudflare deployment instead of this origin.
  const apiUrl = process.env.NEXT_PUBLIC_AGENT_API_URL || (typeof window !== 'undefined' ? `${window.location.origin}` : '');

  return (
    <div className="space-y-5">
      <Notice tone="info" icon={<KeyRound className="size-4" />}>
        The local agent authenticates to this dashboard&apos;s API with a token. Only a SHA-256 hash is stored, so the token is shown once. Revoke it here if your Mac is lost.
      </Notice>
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Token name" className="min-w-[200px] flex-1">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          </Field>
          <Button variant="primary" icon={<Plus className="size-4" />} loading={creating} onClick={create}>
            Create token
          </Button>
        </div>
      </Card>
      <ErrorBox error={q.error} />
      <Card className="overflow-hidden">
        {!q.data?.length ? (
          <EmptyState icon={<KeyRound className="size-5" />} title={q.loading ? 'Loading…' : 'No agent tokens'} description="Create one to connect the local agent on your MacBook." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Prefix</Th>
                <Th>Created</Th>
                <Th>Last used</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {q.data.map((t) => (
                <tr key={t.id}>
                  <Td className="font-medium">{t.name}</Td>
                  <Td className="font-mono text-xs text-muted">{t.token_prefix}…</Td>
                  <Td className="text-muted">{formatDate(t.created_at)}</Td>
                  <Td className="text-muted">{t.last_used_at ? timeAgo(t.last_used_at) : 'Never'}</Td>
                  <Td>{t.revoked_at ? <Badge>Revoked</Badge> : <Badge tone="success">Active</Badge>}</Td>
                  <Td className="text-right">
                    {!t.revoked_at && (
                      <Button size="sm" variant="danger" onClick={() => setRevoking(t)}>
                        Revoke
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Dialog open={!!newToken} onClose={() => setNewToken(null)} wide title="Your new agent token" description="Copy it now. It won't be shown again.">
        {newToken && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2 p-3">
              <code className="min-w-0 flex-1 font-mono text-xs break-all text-fg">{newToken}</code>
              <CopyButton text={newToken} />
            </div>
            <div className="text-sm text-fg">
              Add these lines to <code className="rounded bg-surface-2 px-1">apps/agent/.env</code> on your MacBook:
            </div>
            <div className="relative">
              <pre className="overflow-x-auto rounded-lg bg-surface-2 p-3 font-mono text-xs text-fg">{`DASHBOARD_URL=${apiUrl}\nAGENT_TOKEN=${newToken}`}</pre>
              <div className="absolute top-2 right-2">
                <CopyButton text={`DASHBOARD_URL=${apiUrl}\nAGENT_TOKEN=${newToken}`} label="Copy both" />
              </div>
            </div>
            <Notice tone="warning" icon={<ShieldAlert className="size-4" />}>
              Treat this like a password. Never commit it or paste it into a demo project.
            </Notice>
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title="Revoke token?"
        description={revoking ? `${revoking.name} (${revoking.token_prefix}…)` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRevoking(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={revoke}>
              Revoke
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">The agent using this token will stop being able to sync until you give it a new one.</p>
      </Dialog>
    </div>
  );
}
