'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowUp,
  BarChart3,
  Bell,
  Bot,
  Check,
  Copy,
  FileText,
  Folder,
  LayoutDashboard,
  MessageSquare,
  Mic,
  MicOff,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Users,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { ai, cx } from '@/lib/content';
import { askAi, type Msg } from '@/lib/ai-client';
import type { AiMode, Section } from '@/lib/types';
import { Icon } from '../Icon';
import { Heading, Shell } from './primitives';

/* ---------- tiny, safe markdown: paragraphs, bullet/numbered lists, **bold** ---------- */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>));
}
export function RichText({ text, className }: { text: string; className?: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (!list.length) return;
    blocks.push(
      <ul key={blocks.length} className="my-1.5 list-disc space-y-1 pl-5">
        {list.map((l, i) => <li key={i}>{inline(l)}</li>)}
      </ul>,
    );
    list = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const m = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (m) list.push(m[1]!);
    else {
      flush();
      if (line) blocks.push(<p key={blocks.length} className="my-1.5 first:mt-0 last:mb-0">{inline(line.replace(/^#+\s*/, ''))}</p>);
    }
  }
  flush();
  return <div className={className}>{blocks}</div>;
}

function Avatar({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={cx('grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand to-accent text-brand-contrast shadow-sm', size === 'sm' ? 'h-7 w-7' : size === 'lg' ? 'h-12 w-12' : 'h-9 w-9')} aria-hidden="true">
      <Sparkles className={size === 'lg' ? 'h-6 w-6' : 'h-4 w-4'} />
    </span>
  );
}

function SourceBadge({ live }: { live: boolean | null }) {
  if (live === null) return <span className="flex items-center gap-1.5 text-xs text-muted"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />Online</span>;
  return live ? (
    <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-600"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Live AI</span>
  ) : (
    <span className="flex items-center gap-1.5 text-xs text-muted" title="Live AI unavailable here; showing a prepared answer"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" />Sample answers</span>
  );
}

function Thinking() {
  return (
    <span className="inline-flex gap-1 py-1" aria-label="Thinking">
      {[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${i * 120}ms` }} />)}
    </span>
  );
}

/* ---------- Chat panel (used by the chat section, the floating launcher and the app copilot) ---------- */
export function ChatPanel({ mode = 'chat', prompts, title, subtitle, className, onClose }: { mode?: AiMode; prompts?: string[]; title?: string; subtitle?: string; className?: string; onClose?: () => void }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<boolean | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  const chips = (prompts ?? ai.suggested_prompts).slice(0, 4);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);
  useEffect(() => () => abort.current?.abort(), []);

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    setDraft('');
    setBusy(true);
    const history: Msg[] = [...messages, { role: 'user', content: q.slice(0, 1000) }];
    setMessages([...history, { role: 'assistant', content: '' }]);
    abort.current = new AbortController();
    const res = await askAi(mode, { messages: history }, (t) => setMessages([...history, { role: 'assistant', content: t }]), abort.current.signal);
    setLive(res.live);
    setBusy(false);
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(draft);
  };

  return (
    <div className={cx('flex min-h-0 flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-xl shadow-black/5', className)}>
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <Avatar />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold leading-tight">{title ?? ai.assistant_name}</p>
          <p className="truncate text-xs text-muted">{subtitle ?? ai.role}</p>
        </div>
        <SourceBadge live={live} />
        {messages.length > 0 && (
          <button type="button" onClick={() => { abort.current?.abort(); setMessages([]); setBusy(false); }} className="rounded-full p-1.5 text-muted transition hover:bg-surface-2 hover:text-ink" aria-label="New conversation">
            <RotateCcw className="h-4 w-4" />
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-muted transition hover:bg-surface-2 hover:text-ink" aria-label="Close chat">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5" aria-live="polite">
        <div className="flex gap-2.5">
          <Avatar size="sm" />
          <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-surface-2 px-4 py-2.5 text-[15px] leading-relaxed">{ai.greeting}</div>
        </div>
        {messages.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand px-4 py-2.5 text-[15px] leading-relaxed text-brand-contrast">{m.content}</div>
          ) : (
            <div key={i} className="flex gap-2.5">
              <Avatar size="sm" />
              <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-surface-2 px-4 py-2.5 text-[15px] leading-relaxed">{m.content ? <RichText text={m.content} /> : <Thinking />}</div>
            </div>
          ),
        )}
        {!messages.length && chips.length > 0 && (
          <div className="flex flex-wrap gap-2 pl-9">
            {chips.map((c) => (
              <button key={c} type="button" onClick={() => void send(c)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-left text-sm transition hover:border-brand hover:text-brand">
                {c}
              </button>
            ))}
          </div>
        )}
      </div>

      <form onSubmit={onSubmit} className="border-t border-line p-3">
        <div className="flex items-end gap-2 rounded-2xl border border-line bg-surface-2 p-1.5 pl-4 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/30">
          <label htmlFor={`ask-${mode}`} className="sr-only">Message {ai.assistant_name}</label>
          <textarea
            id={`ask-${mode}`}
            rows={1}
            value={draft}
            maxLength={1000}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(draft);
              }
            }}
            placeholder={`Ask ${ai.assistant_name} anything…`}
            className="ai-input max-h-32 min-h-[2.25rem] flex-1 resize-none bg-transparent py-1.5 text-[15px] outline-none placeholder:text-muted"
          />
          <button type="submit" disabled={busy || !draft.trim()} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand text-brand-contrast transition hover:opacity-90 disabled:opacity-40" aria-label="Send">
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2 text-center text-[11px] text-muted">AI demo assistant. Answers can be wrong.</p>
      </form>
    </div>
  );
}

/* ---------- Section: AI chat assistant ---------- */
export function AiChat({ s, tinted }: { s: Section; tinted?: boolean }) {
  return (
    <Shell section={s} tinted={tinted}>
      <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.1fr]">
        <div>
          <Heading section={s} />
          {s.body && <p className="mt-4 text-muted">{s.body}</p>}
          <ul className="mt-8 space-y-4">
            {(s.items ?? []).slice(0, 4).map((it) => (
              <li key={it.title} className="flex gap-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-brand/10 text-brand"><Icon name={it.icon} className="h-5 w-5" /></span>
                <span>
                  <span className="block font-semibold">{it.title}</span>
                  {it.description && <span className="text-sm text-muted">{it.description}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="relative">
          <div className="absolute -inset-x-3 -inset-y-6 rounded-[2.5rem] bg-gradient-to-br from-brand/20 via-accent/10 to-transparent blur-2xl sm:-inset-6" aria-hidden="true" />
          <ChatPanel className="relative h-[560px]" />
        </div>
      </div>
    </Shell>
  );
}

/* ---------- Floating chat launcher (every page, unless the page already has a chat section) ---------- */
export function ChatLauncher() {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    setHidden(!!document.querySelector('[data-section="ai_chat"]'));
  }, []);
  if (hidden) return null;
  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-3 sm:bottom-6 sm:right-6">
      {open && <ChatPanel className="h-[min(560px,calc(100vh-7rem))] w-[min(380px,calc(100vw-2rem))]" onClose={() => setOpen(false)} />}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="group flex items-center gap-2 rounded-full bg-brand py-3 pl-4 pr-5 font-semibold text-brand-contrast shadow-xl shadow-black/20 transition hover:scale-[1.03]"
        aria-expanded={open}
      >
        {open ? <X className="h-5 w-5" /> : <MessageSquare className="h-5 w-5" />}
        <span className="text-sm">{open ? 'Close' : `Ask ${ai.assistant_name}`}</span>
      </button>
    </div>
  );
}

/* ---------- Section: AI generator tool ---------- */
export function AiGenerator({ s, tinted }: { s: Section; tinted?: boolean }) {
  const g = ai.generator;
  const [input, setInput] = useState(g?.examples[0]?.input ?? '');
  const [option, setOption] = useState(g?.options?.[0] ?? '');
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<boolean | null>(null);
  const [secs, setSecs] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  if (!g) return null;

  async function run(e?: FormEvent) {
    e?.preventDefault();
    if (!input.trim() || busy) return;
    setBusy(true);
    setOutput('');
    setSecs(null);
    const t0 = performance.now();
    const res = await askAi('generate', { input: input.slice(0, 1500), option }, setOutput);
    setLive(res.live);
    setSecs((performance.now() - t0) / 1000);
    setBusy(false);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  }

  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} center />
      <div className="mx-auto mt-12 grid max-w-6xl overflow-hidden rounded-3xl border border-line bg-surface shadow-xl shadow-black/5 lg:grid-cols-2">
        <form onSubmit={run} className="flex flex-col gap-5 border-b border-line p-6 sm:p-8 lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-2 text-sm font-semibold text-brand"><Wand2 className="h-4 w-4" /> {g.title}</div>
          {g.options && g.options.length > 0 && (
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{g.option_label ?? 'Style'}</legend>
              <div className="flex flex-wrap gap-2">
                {g.options.map((o) => (
                  <button key={o} type="button" onClick={() => setOption(o)} aria-pressed={option === o} className={cx('rounded-full border px-3.5 py-1.5 text-sm transition', option === o ? 'border-brand bg-brand text-brand-contrast' : 'border-line hover:border-brand')}>
                    {o}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex flex-1 flex-col">
            <label htmlFor="gen-input" className="mb-2 text-sm font-medium">{g.input_label}</label>
            <textarea id="gen-input" value={input} maxLength={1500} onChange={(e) => setInput(e.target.value)} placeholder={g.input_placeholder} className="min-h-[160px] flex-1 resize-none rounded-2xl border border-line bg-surface-2 p-4 text-[15px] leading-relaxed outline-none focus:border-brand" />
          </div>
          {g.examples.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted">Try:</span>
              {g.examples.slice(0, 3).map((ex, i) => (
                <button key={i} type="button" onClick={() => { setInput(ex.input); if (ex.option) setOption(ex.option); }} className="max-w-[14rem] truncate rounded-full bg-surface-2 px-3 py-1 transition hover:text-brand">
                  {ex.input}
                </button>
              ))}
            </div>
          )}
          <button type="submit" disabled={busy || !input.trim()} className="inline-flex items-center justify-center gap-2 rounded-full bg-brand px-6 py-3.5 font-semibold text-brand-contrast transition hover:opacity-90 disabled:opacity-50">
            <Sparkles className={cx('h-4 w-4', busy && 'animate-spin')} /> {busy ? 'Generating…' : g.cta_label}
          </button>
        </form>
        <div className="flex min-h-[360px] flex-col bg-surface-2/60 p-6 sm:p-8">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold">{g.output_label}</p>
            <div className="flex items-center gap-3">
              {secs != null && <span className="text-xs text-muted">{secs.toFixed(1)}s</span>}
              {live !== null && <SourceBadge live={live} />}
              {output && !busy && (
                <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium transition hover:border-brand">
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy'}
                </button>
              )}
            </div>
          </div>
          <div className="mt-4 flex-1 rounded-2xl border border-line bg-surface p-5 text-[15px] leading-relaxed" aria-live="polite">
            {output ? (
              <RichText text={output} />
            ) : busy ? (
              <Thinking />
            ) : (
              <div className="grid h-full place-items-center text-center text-muted">
                <div>
                  <Sparkles className="mx-auto h-8 w-8 text-brand/40" />
                  <p className="mt-3 text-sm">Your result appears here.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}

/* ---------- Section: voice assistant (browser speech recognition + speech synthesis, free) ---------- */
type SR = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; abort: () => void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };
type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const en = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const pref = [/natural/i, /neural/i, /samantha/i, /google us english/i, /ava/i, /aria/i, /jenny/i];
  for (const p of pref) {
    const v = en.find((x) => p.test(x.name));
    if (v) return v;
  }
  return en[0] ?? voices[0] ?? null;
}

export function AiVoice({ s, tinted }: { s: Section; tinted?: boolean }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const [supported, setSupported] = useState(true);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [live, setLive] = useState<boolean | null>(null);
  const rec = useRef<SR | null>(null);
  const history = useRef<Msg[]>([]);
  const finalText = useRef('');

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
    setSupported(!!(w.SpeechRecognition ?? w.webkitSpeechRecognition));
    window.speechSynthesis?.getVoices();
    return () => {
      rec.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  function speak(text: string) {
    const synth = window.speechSynthesis;
    if (!synth) return setPhase('idle');
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/[*#_`>-]/g, ' '));
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = 1.02;
    u.onend = () => setPhase('idle');
    u.onerror = () => setPhase('idle');
    setPhase('speaking');
    synth.speak(u);
  }

  async function answer(q: string) {
    if (!q.trim()) return setPhase('idle');
    setHeard(q);
    setReply('');
    setPhase('thinking');
    history.current = [...history.current, { role: 'user' as const, content: q.slice(0, 600) }].slice(-6);
    const res = await askAi('voice', { messages: history.current }, setReply);
    setLive(res.live);
    history.current = [...history.current, { role: 'assistant' as const, content: res.text }];
    speak(res.text);
  }

  function toggle() {
    setError('');
    if (phase === 'speaking') {
      window.speechSynthesis?.cancel();
      return setPhase('idle');
    }
    if (phase === 'listening') return rec.current?.stop();
    if (phase !== 'idle') return;
    const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return setSupported(false);
    const r = new Ctor();
    r.lang = 'en-US';
    r.interimResults = true;
    r.continuous = false;
    finalText.current = '';
    r.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i]![0]!.transcript;
      finalText.current = text;
      setHeard(text);
    };
    r.onerror = (e) => {
      setError(e.error === 'not-allowed' ? 'Microphone access was blocked. Allow it in the address bar, or type below.' : e.error === 'no-speech' ? "I didn't catch that. Tap and try again." : '');
    };
    r.onend = () => void answer(finalText.current);
    rec.current = r;
    window.speechSynthesis?.cancel();
    setHeard('');
    setReply('');
    setPhase('listening');
    try {
      r.start();
    } catch {
      setPhase('idle');
    }
  }

  const label = { idle: 'Tap to talk', listening: 'Listening… tap to stop', thinking: 'Thinking…', speaking: 'Speaking… tap to stop' }[phase];
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} center />
      <div className="relative mx-auto mt-12 max-w-3xl overflow-hidden rounded-[2rem] bg-[#0b0f1a] px-6 py-12 text-white shadow-2xl sm:px-12">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,color-mix(in_srgb,var(--brand)_45%,transparent),transparent_60%)]" aria-hidden="true" />
        <div className="relative flex flex-col items-center text-center">
          <div className="flex items-center gap-3 text-sm text-white/70">
            <Bot className="h-4 w-4" /> {ai.assistant_name} · {ai.role}
            {live !== null && <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px]">{live ? 'Live AI' : 'Sample answer'}</span>}
          </div>
          <button type="button" onClick={toggle} disabled={phase === 'thinking'} className="group relative mt-10 grid h-36 w-36 place-items-center rounded-full focus-visible:outline-offset-8" aria-label={label}>
            {(phase === 'listening' || phase === 'speaking') && (
              <>
                <span className="absolute inset-0 animate-ping rounded-full bg-[var(--brand)] opacity-25" />
                <span className="absolute -inset-4 animate-pulse rounded-full border border-white/20" />
              </>
            )}
            <span className={cx('absolute inset-0 rounded-full bg-gradient-to-br from-[var(--brand)] to-[var(--accent)] shadow-[0_0_80px_-10px_var(--brand)] transition', phase === 'thinking' && 'animate-pulse')} />
            <span className="relative">{phase === 'speaking' ? <Volume2 className="h-12 w-12" /> : phase === 'listening' ? <MicOff className="h-12 w-12" /> : <Mic className="h-12 w-12" />}</span>
          </button>
          <p className="mt-8 font-medium">{supported ? label : 'Voice input needs Chrome, Edge or Safari. Type your question instead.'}</p>
          {error && <p className="mt-2 text-sm text-amber-300">{error}</p>}
          <div className="mt-8 w-full space-y-3 text-left" aria-live="polite">
            {heard && <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-white/15 px-4 py-2.5">{heard}</p>}
            {reply && <p className="w-fit max-w-[85%] rounded-2xl rounded-tl-md bg-white px-4 py-2.5 text-slate-900">{reply}</p>}
          </div>
          {!heard && (s.items ?? []).length > 0 && (
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {(s.items ?? []).slice(0, 3).map((it) => (
                <button key={it.title} type="button" onClick={() => void answer(it.title)} className="rounded-full border border-white/20 px-3.5 py-1.5 text-sm text-white/80 transition hover:bg-white/10">
                  “{it.title}”
                </button>
              ))}
            </div>
          )}
          <form
            className="mt-8 flex w-full max-w-md gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const q = typed;
              setTyped('');
              void answer(q);
            }}
          >
            <label htmlFor="voice-typed" className="sr-only">Or type your question</label>
            <input id="voice-typed" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={600} placeholder="Or type a question…" className="flex-1 rounded-full border border-white/20 bg-white/10 px-4 py-2.5 text-sm outline-none placeholder:text-white/50 focus:border-white/50" />
            <button type="submit" disabled={!typed.trim() || phase === 'thinking'} className="rounded-full bg-white px-4 text-sm font-semibold text-slate-900 disabled:opacity-40">Ask</button>
          </form>
        </div>
      </div>
    </Shell>
  );
}

/* ---------- Section: SaaS app workspace with an AI copilot ---------- */
const NAV_ICONS = [LayoutDashboard, FileText, Users, BarChart3, Folder, Settings];

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function AreaChart({ seed }: { seed: string }) {
  const pts = useMemo(() => {
    let v = 40 + (hash(seed) % 20);
    return Array.from({ length: 14 }, (_, i) => {
      v = Math.max(15, Math.min(95, v + ((hash(`${seed}${i}`) % 21) - 7)));
      return v;
    });
  }, [seed]);
  const w = 560;
  const h = 150;
  const step = w / (pts.length - 1);
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)} ${(h - (p / 100) * h).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-36 w-full" preserveAspectRatio="none" role="img" aria-label="Trend over the last 14 days (illustrative)">
      <defs>
        <linearGradient id="app-area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--brand)" stopOpacity="0.35" />
          <stop offset="1" stopColor="var(--brand)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((y) => <line key={y} x1="0" x2={w} y1={h * y} y2={h * y} stroke="var(--line)" strokeDasharray="4 6" />)}
      <path d={`${line} L${w} ${h} L0 ${h} Z`} fill="url(#app-area)" />
      <path d={line} fill="none" stroke="var(--brand)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function AppWorkspace({ s, tinted }: { s: Section; tinted?: boolean }) {
  const app = ai.app;
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState('');
  if (!app) return null;
  const rows = app.table.rows.filter((r) => !query || r.join(' ').toLowerCase().includes(query.toLowerCase()));
  const statusTone = (v: string) =>
    /done|paid|active|complete|resolved|won|live|approved|sent/i.test(v) ? 'bg-emerald-500/12 text-emerald-600' : /risk|overdue|failed|lost|urgent|high|blocked/i.test(v) ? 'bg-rose-500/12 text-rose-600' : /pending|review|draft|open|new|progress|waiting/i.test(v) ? 'bg-amber-500/15 text-amber-700' : '';

  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} center />
      <div className="relative mt-12">
        <div className="absolute -inset-x-3 -inset-y-8 rounded-[3rem] bg-gradient-to-b from-brand/25 via-accent/10 to-transparent blur-3xl sm:-inset-8" aria-hidden="true" />
        <div className="relative overflow-hidden rounded-[1.75rem] border border-line bg-surface shadow-2xl shadow-black/10">
          <div className="flex items-center gap-3 border-b border-line bg-surface-2 px-4 py-3">
            <div className="flex gap-1.5" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
            </div>
            <p className="text-sm font-semibold">{app.name}</p>
            <div className="ml-auto hidden items-center gap-2 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-muted sm:flex">
              <Search className="h-3.5 w-3.5" />
              <label htmlFor="app-search" className="sr-only">Search</label>
              <input id="app-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search…" className="w-40 bg-transparent outline-none" />
            </div>
            <Bell className="h-4 w-4 text-muted" aria-hidden="true" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[200px_minmax(0,1fr)_340px]">
            <nav className="hidden border-r border-line p-3 lg:block" aria-label={`${app.name} navigation`}>
              {app.nav.slice(0, 6).map((n, i) => {
                const I = NAV_ICONS[i % NAV_ICONS.length]!;
                return (
                  <button key={n} type="button" onClick={() => setActive(i)} className={cx('mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition', active === i ? 'bg-brand/10 font-semibold text-brand' : 'text-muted hover:bg-surface-2 hover:text-ink')}>
                    <I className="h-4 w-4" /> {n}
                  </button>
                );
              })}
            </nav>

            <div className="min-w-0 p-5">
              <p className="text-lg font-semibold">{app.nav[active] ?? app.nav[0]}</p>
              <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
                {app.kpis.slice(0, 4).map((k) => (
                  <div key={k.label} className="rounded-2xl border border-line p-4">
                    <p className="truncate text-xs text-muted">{k.label}</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums">{k.value}</p>
                    <p className={cx('mt-1 text-xs font-medium', /^-|down/i.test(k.trend) ? 'text-rose-600' : 'text-emerald-600')}>{k.trend}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 rounded-2xl border border-line p-4">
                <div className="flex items-center justify-between text-xs text-muted"><span>Last 14 days</span><span>Illustrative data</span></div>
                <AreaChart seed={`${app.name}${active}`} />
              </div>
              <div className="mt-4 overflow-x-auto rounded-2xl border border-line">
                <p className="border-b border-line px-4 py-3 text-sm font-semibold">{app.table.title}</p>
                <table className="w-full min-w-[520px] text-left text-sm">
                  <thead>
                    <tr className="text-xs uppercase tracking-wide text-muted">
                      {app.table.columns.map((c) => <th key={c} className="px-4 py-2.5 font-medium">{c}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 6).map((r, i) => (
                      <tr key={i} className="border-t border-line">
                        {r.map((cell, j) => {
                          const tone = j === r.length - 1 ? statusTone(cell) : '';
                          return (
                            <td key={j} className={cx('px-4 py-3', j === 0 && 'font-medium')}>
                              {tone ? <span className={cx('rounded-full px-2.5 py-1 text-xs font-semibold', tone)}>{cell}</span> : cell}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                    {!rows.length && (
                      <tr>
                        <td colSpan={app.table.columns.length} className="px-4 py-6 text-center text-muted">No matches</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <aside className="border-t border-line p-3 lg:border-l lg:border-t-0" aria-label="AI copilot">
              <ChatPanel mode="copilot" prompts={app.copilot_prompts} title={/copilot/i.test(ai.assistant_name) ? ai.assistant_name : `${ai.assistant_name} Copilot`} subtitle={`Ask about your ${app.name} data`} className="h-[560px] border-0 shadow-none" />
            </aside>
          </div>
        </div>
      </div>
    </Shell>
  );
}
