'use client';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Browser Supabase client. Uses only the public URL + anon/publishable key; every
 * query runs as the signed-in user and is constrained by Row Level Security.
 * The service-role key is never referenced in the dashboard bundle.
 */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

export const MISSING_ENV: string[] = [
  ...(url ? [] : ['NEXT_PUBLIC_SUPABASE_URL']),
  ...(anonKey ? [] : ['NEXT_PUBLIC_SUPABASE_ANON_KEY']),
];

export const isConfigured = MISSING_ENV.length === 0;

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!isConfigured) throw new Error(`Supabase is not configured: missing ${MISSING_ENV.join(', ')}`);
  if (!client) {
    client = createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }
  return client;
}

/** Normalise a Supabase/PostgREST error into a readable message. */
export function errorMessage(err: unknown): string {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  const e = err as { message?: string; details?: string; hint?: string };
  return [e.message, e.details && e.details.length < 200 ? e.details : null].filter(Boolean).join(': ') || 'Unknown error';
}

/** Run an RPC and throw a readable error if it fails. */
export async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase().rpc(name, args);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}
