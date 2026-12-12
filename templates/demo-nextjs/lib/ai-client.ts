// Browser side of the AI features. Streams from /api/ai (a Cloudflare Pages Function
// running Workers AI). When live AI is unavailable (local preview, quota, network),
// it falls back to answers pre-generated at build time, so the demo always works.
import { ai } from './content';
import type { AiMode, QA } from './types';

export type Msg = { role: 'user' | 'assistant'; content: string };
export interface AiRequest {
  messages?: Msg[];
  input?: string;
  option?: string;
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);

export function bestMatch<T>(text: string, list: T[], key: (t: T) => string): T | null {
  const w = words(text);
  let best: T | null = null;
  let score = 0;
  for (const it of list) {
    const k = words(key(it));
    let n = 0;
    k.forEach((x) => {
      if (w.has(x)) n++;
    });
    const s = n / Math.max(1, Math.sqrt(k.size * Math.max(1, w.size)));
    if (s > score) {
      score = s;
      best = it;
    }
  }
  return score >= 0.25 ? best : null;
}

export function fallbackAnswer(mode: AiMode, req: AiRequest): string {
  if (mode === 'generate') {
    const ex = ai.generator?.examples ?? [];
    const hit = bestMatch(`${req.input ?? ''} ${req.option ?? ''}`, ex, (e) => `${e.input} ${e.option ?? ''}`) ?? ex[0];
    return hit?.output ?? ai.offline_reply;
  }
  const last = [...(req.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '';
  const pool: QA[] = mode === 'copilot' ? [...(ai.app?.copilot_answers ?? []), ...ai.answers] : ai.answers;
  return bestMatch(last, pool, (a) => a.q)?.a ?? ai.offline_reply;
}

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

async function typeOut(text: string, onText: (t: string) => void, signal?: AbortSignal) {
  if (reducedMotion()) return onText(text);
  for (let i = 0; i <= text.length; i += 4) {
    if (signal?.aborted) return;
    onText(text.slice(0, i));
    await new Promise((r) => setTimeout(r, 12));
  }
  onText(text);
}

/** Ask the AI. Calls onText with the growing answer; resolves with the full text and whether it was live. */
export async function askAi(mode: AiMode, req: AiRequest, onText: (t: string) => void, signal?: AbortSignal): Promise<{ text: string; live: boolean }> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25_000);
    signal?.addEventListener('abort', () => ctrl.abort());
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode, ...req }),
      signal: ctrl.signal,
    });
    if (!res.ok || !res.body || !(res.headers.get('content-type') ?? '').includes('event-stream')) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let full = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const d = t.slice(5).trim();
        if (!d || d === '[DONE]') continue;
        try {
          const j = JSON.parse(d) as { response?: string; choices?: { delta?: { content?: string } }[] };
          const piece = j.response ?? j.choices?.[0]?.delta?.content ?? '';
          if (piece) {
            full += piece;
            onText(full);
          }
        } catch {
          /* partial or non-JSON line */
        }
      }
    }
    clearTimeout(timer);
    if (!full.trim()) throw new Error('empty answer');
    return { text: full.trim(), live: true };
  } catch {
    if (signal?.aborted) return { text: '', live: false };
    const text = fallbackAnswer(mode, req);
    await typeOut(text, onText, signal);
    return { text, live: false };
  }
}
