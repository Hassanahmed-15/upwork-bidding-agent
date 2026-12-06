/**
 * Ollama client (local only; the host is validated as loopback in config.ts).
 * Structured outputs: zod schema -> JSON Schema -> Ollama `format`, then validated
 * with zod again, with one automatic repair round-trip on failure.
 */
import { z } from 'zod';
import { errorMessage, logger } from '../core/log';

const log = logger('ollama');

export interface LlmUsage {
  model: string;
  tokensIn: number;
  tokensOut: number;
  durationMs: number;
}

export interface ChatOptions {
  model: string;
  system: string;
  user: string;
  temperature?: number;
  numCtx?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Hard cap on generated tokens (num_predict). */
  maxTokens?: number;
}

interface OllamaChatResponse {
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

export class OllamaError extends Error {}

export class OllamaClient {
  private host: string;
  private thinkSupported = new Map<string, boolean>();

  constructor(host: string) {
    this.host = host.replace(/\/+$/, '');
  }

  async version(): Promise<string | null> {
    try {
      const res = await fetch(`${this.host}/api/version`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return null;
      return ((await res.json()) as { version?: string }).version ?? null;
    } catch {
      return null;
    }
  }

  async listModels(): Promise<{ name: string; size: number; parameter_size?: string }[]> {
    const res = await fetch(`${this.host}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new OllamaError(`Ollama /api/tags returned ${res.status}`);
    const json = (await res.json()) as { models?: { name: string; size: number; details?: { parameter_size?: string } }[] };
    return (json.models ?? []).map((m) => ({ name: m.name, size: m.size, parameter_size: m.details?.parameter_size }));
  }

  async hasModel(model: string): Promise<boolean> {
    const models = await this.listModels();
    const want = model.includes(':') ? model : `${model}:latest`;
    return models.some((m) => m.name === want || m.name === model);
  }

  /**
   * Streaming chat. Streaming matters: with stream:false Ollama sends no headers until
   * generation ends and Node's fetch aborts after 5 minutes without headers.
   * num_predict caps runaway generations (small models can loop inside JSON strings).
   */
  private async chat(opts: ChatOptions, format?: unknown, extraMessages: { role: string; content: string }[] = []): Promise<{ content: string; usage: LlmUsage }> {
    const started = Date.now();
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? 15 * 60_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    const think = this.thinkSupported.get(opts.model) === false ? undefined : false;
    const body = {
      model: opts.model,
      stream: true,
      keep_alive: '15m',
      ...(think === false ? { think: false } : {}),
      ...(format ? { format } : {}),
      options: {
        temperature: opts.temperature ?? 0.3,
        num_ctx: opts.numCtx ?? 16384,
        num_predict: opts.maxTokens ?? 4096,
        repeat_penalty: 1.08,
      },
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user },
        ...extraMessages,
      ],
    };
    let res: Response;
    try {
      res = await fetch(`${this.host}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
    } catch (err) {
      if (signal.aborted) throw new OllamaError(`Ollama request timed out or was cancelled (${opts.model})`);
      throw new OllamaError(`Cannot reach Ollama at ${this.host}: ${errorMessage(err)}. Is it running? (brew services start ollama)`);
    }
    if (!res.ok || !res.body) {
      const json = (await res.json().catch(() => ({}))) as OllamaChatResponse;
      const msg = json.error ?? `HTTP ${res.status}`;
      if (/does not support thinking|think/i.test(msg) && think === false) {
        this.thinkSupported.set(opts.model, false);
        return this.chat(opts, format, extraMessages);
      }
      if (/not found/i.test(msg)) throw new OllamaError(`Model "${opts.model}" is not installed. Run: ollama pull ${opts.model}`);
      throw new OllamaError(`Ollama error: ${msg}`);
    }
    let content = '';
    let tokensIn = 0;
    let tokensOut = 0;
    let doneReason = '';
    let buffer = '';
    const decoder = new TextDecoder();
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const part = JSON.parse(line) as OllamaChatResponse & { done?: boolean; done_reason?: string };
          if (part.error) throw new OllamaError(`Ollama error: ${part.error}`);
          content += part.message?.content ?? '';
          if (part.done) {
            tokensIn = part.prompt_eval_count ?? 0;
            tokensOut = part.eval_count ?? 0;
            doneReason = part.done_reason ?? '';
          }
        }
      }
    } catch (err) {
      if (signal.aborted) throw new OllamaError(`Ollama request timed out or was cancelled (${opts.model}) after ${Math.round((Date.now() - started) / 1000)}s`);
      throw err;
    }
    if (doneReason === 'length') log.warn(`Generation hit the ${body.options.num_predict}-token cap (${opts.model}); output may be truncated`);
    return { content, usage: { model: opts.model, tokensIn, tokensOut, durationMs: Date.now() - started } };
  }

  /** Structured JSON from a vision model given images (base64 JPEG/PNG). */
  async visionJson<T extends z.ZodType>(schema: T, opts: ChatOptions & { images: Buffer[] }): Promise<{ data: z.output<T>; usage: LlmUsage }> {
    const started = Date.now();
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? 5 * 60_000);
    const res = await fetch(`${this.host}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
      body: JSON.stringify({
        model: opts.model,
        stream: false,
        keep_alive: '5m',
        format: toOllamaSchema(schema),
        options: { temperature: 0.1, num_ctx: opts.numCtx ?? 8192 },
        messages: [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.user, images: opts.images.map((b) => b.toString('base64')) },
        ],
      }),
    });
    const json = (await res.json().catch(() => ({}))) as OllamaChatResponse;
    if (!res.ok || json.error) throw new OllamaError(`Vision model error: ${json.error ?? res.status}`);
    const parsed = parseJson(schema, json.message?.content ?? '');
    if (!parsed.ok) throw new OllamaError(`Vision model returned invalid JSON: ${parsed.error.slice(0, 300)}`);
    return { data: parsed.data, usage: { model: opts.model, tokensIn: json.prompt_eval_count ?? 0, tokensOut: json.eval_count ?? 0, durationMs: Date.now() - started } };
  }

  /** Free-form text (used for code generation). Strips a surrounding markdown fence if present. */
  async text(opts: ChatOptions): Promise<{ text: string; usage: LlmUsage }> {
    const { content, usage } = await this.chat(opts);
    return { text: stripFence(content), usage };
  }

  /** Structured JSON validated against `schema`. */
  async json<T extends z.ZodType>(schema: T, opts: ChatOptions & { requireAll?: boolean }): Promise<{ data: z.output<T>; usage: LlmUsage }> {
    const format = toOllamaSchema(schema, opts.requireAll ?? true);
    const first = await this.chat(opts, format);
    const parsed = parseJson(schema, first.content);
    if (parsed.ok) return { data: parsed.data, usage: first.usage };

    log.warn(`Structured output failed validation (${opts.model}); requesting repair: ${parsed.error.slice(0, 300)}`);
    const repair = await this.chat(opts, format, [
      { role: 'assistant', content: first.content.slice(0, 8000) },
      { role: 'user', content: `That JSON did not match the required schema: ${parsed.error.slice(0, 1500)}\nReturn ONLY corrected JSON that matches the schema.` },
    ]);
    const second = parseJson(schema, repair.content);
    if (!second.ok) throw new OllamaError(`Model returned invalid structured output twice: ${second.error.slice(0, 500)}`);
    const usage: LlmUsage = {
      model: opts.model,
      tokensIn: first.usage.tokensIn + repair.usage.tokensIn,
      tokensOut: first.usage.tokensOut + repair.usage.tokensOut,
      durationMs: first.usage.durationMs + repair.usage.durationMs,
    };
    return { data: second.data, usage };
  }
}

/**
 * zod -> JSON Schema for Ollama's grammar-constrained decoding.
 * 'input' mode is used because 'output' mode turns every .transform() field into {}
 * (no type guidance). With requireAll, every declared key must be emitted, so the
 * model fills defaults explicitly instead of silently omitting fields.
 */
export function toOllamaSchema(schema: z.ZodType, requireAll = true): unknown {
  const js = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  if (!requireAll) return js;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    if (n.type === 'object' && n.properties && typeof n.properties === 'object') {
      n.required = Object.keys(n.properties as object);
      for (const v of Object.values(n.properties as object)) walk(v);
    }
    if (n.items) walk(n.items);
    for (const key of ['anyOf', 'oneOf', 'allOf'] as const) if (Array.isArray(n[key])) (n[key] as unknown[]).forEach(walk);
  };
  walk(js);
  return js;
}

export function stripFence(text: string): string {
  const t = text.trim();
  const m = t.match(/^```[a-zA-Z0-9]*\n([\s\S]*?)\n?```\s*$/);
  return m ? m[1]! : t;
}

function parseJson<T extends z.ZodType>(schema: T, raw: string): { ok: true; data: z.output<T> } | { ok: false; error: string } {
  let value: unknown;
  try {
    value = JSON.parse(stripFence(raw));
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` };
  }
  const res = schema.safeParse(value);
  if (res.success) return { ok: true, data: res.data };
  return { ok: false, error: res.error.issues.slice(0, 8).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}
