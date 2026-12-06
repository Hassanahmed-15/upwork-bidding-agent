'use client';

import { supabase } from './supabase';

/** PostgREST returns one-to-one embeds as an object or a single-element array depending on version. */
export function one<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

/** Create signed URLs for private QA screenshots (RLS restricts to the user's own folder). */
export async function signScreenshots(paths: string[], expiresIn = 3600): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(paths)].filter(Boolean);
  if (!unique.length) return out;
  const { data, error } = await supabase().storage.from('qa-screenshots').createSignedUrls(unique, expiresIn);
  if (error) return out;
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) out.set(item.path, item.signedUrl);
  }
  return out;
}
