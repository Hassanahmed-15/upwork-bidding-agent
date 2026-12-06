/**
 * Hardware-aware Ollama model recommendation. Sizes are the Q4 downloads listed on
 * ollama.com (checked December 2026). macOS lets the GPU use roughly 65-75% of
 * unified memory, and the KV cache for a 16k context needs ~1-2 GB on top.
 */
import { cpus, totalmem } from 'node:os';

export interface ModelRecommendation {
  memoryGb: number;
  chip: string;
  defaultModel: string;
  coderModel: string;
  notes: string[];
  pullCommands: string[];
}

export function recommendModels(memBytes = totalmem()): ModelRecommendation {
  const memoryGb = Math.round(memBytes / 1024 ** 3);
  const chip = cpus()[0]?.model ?? 'unknown CPU';
  const notes: string[] = [];
  let defaultModel = 'qwen3.5:9b';
  let coderModel = 'qwen3.5:9b';
  if (memoryGb < 12) {
    defaultModel = 'qwen3.5:4b';
    coderModel = 'qwen2.5-coder:3b';
    notes.push('Under 12 GB: use small models; expect simpler demos.');
  } else if (memoryGb < 24) {
    notes.push('qwen3.5:9b (6.6 GB) fits comfortably with a 16k context and is the best all-rounder at this size.');
    notes.push('qwen2.5-coder:7b (4.7 GB) is a lighter alternative for the Website Coder role.');
    notes.push('qwen3-coder:30b and glm-4.7-flash are 19 GB at Q4 and will not fit in 16 GB of unified memory.');
  } else if (memoryGb < 32) {
    coderModel = 'qwen2.5-coder:14b';
    notes.push('24 GB: qwen2.5-coder:14b (9 GB) for coding; qwen3.5:9b for analysis and writing.');
  } else if (memoryGb < 64) {
    coderModel = 'qwen3-coder:30b';
    notes.push('32 GB+: qwen3-coder:30b (19 GB, 3.3B active MoE) for coding; glm-4.7-flash (19 GB) is a strong alternative.');
  } else {
    defaultModel = 'qwen3.5:27b';
    coderModel = 'qwen3-coder:30b';
    notes.push('64 GB+: qwen3.5:27b for analysis/writing, qwen3-coder:30b for coding.');
  }
  return { memoryGb, chip, defaultModel, coderModel, notes, pullCommands: [...new Set([defaultModel, coderModel])].map((m) => `ollama pull ${m}`) };
}
