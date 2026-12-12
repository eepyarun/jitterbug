import type { AppConfig } from '../config.js';
import type { Explanation, Run } from '../types.js';
import { mockExplain } from './providers/mock.js';
import { openAiExplain } from './providers/openai-compatible.js';

export async function explain(cfg: Pick<AppConfig, 'aiProvider' | 'aiBaseUrl' | 'aiApiKey' | 'aiModel'>, run: Run, compareTo: Run | null,
  log: (m: string) => void = () => {}, fetchImpl?: typeof fetch): Promise<Explanation> {
  const rules = mockExplain(run, compareTo, 'mock');
  if (cfg.aiProvider !== 'openai-compatible') return rules;
  try {
    return await openAiExplain({ baseUrl: cfg.aiBaseUrl, apiKey: cfg.aiApiKey, model: cfg.aiModel, timeoutMs: 10000, fetchImpl }, run, compareTo, rules);
  } catch (e) {
    log(`openai-compatible provider failed, falling back to rules: ${(e as Error).message}`);
    return { ...rules, provider: 'fallback-rules', model: null };
  }
}
