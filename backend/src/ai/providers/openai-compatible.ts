// provider "openai-compatible": POST {AI_BASE_URL}/chat/completions; validates the JSON with zod. Caller falls back to rules on any error.
import { z } from 'zod';
import type { Explanation, Run } from '../../types.js';

export interface OpenAiConfig { baseUrl: string | null; apiKey: string | null; model: string | null; timeoutMs?: number; fetchImpl?: typeof fetch }

const configPatch = z.object({
  workload: z.enum(['idle', 'cpu_stress', 'io_stress']).optional(),
  policy: z.enum(['SCHED_FIFO', 'SCHED_RR', 'SCHED_OTHER']).optional(),
  priority: z.number().int().min(1).max(63).optional(),
  runmask: z.number().int().positive().nullable().optional(),
  mlockall: z.boolean().optional(),
  period_us: z.number().int().min(100).max(100000).optional(),
  payload_bytes: z.number().int().min(8).max(4096).optional(),
  duration_s: z.number().int().min(5).max(120).optional(),
  stress: z.object({ threads: z.number().int().positive().nullable().optional(), priority: z.number().int().min(1).max(63).optional(),
    policy: z.enum(['SCHED_FIFO', 'SCHED_RR', 'SCHED_OTHER']).optional() }).strip().optional(),
  measure: z.array(z.enum(['wake', 'rtt'])).min(1).optional(),
}).strip();

export const LlmExplanationSchema = z.object({
  summary: z.string().min(1),
  findings: z.array(z.object({ severity: z.enum(['critical', 'warning', 'info']), title: z.string(), detail: z.string(),
    evidence: z.record(z.unknown()).default({}) })).min(1),
  suggestions: z.array(z.object({ title: z.string(), rationale: z.string(), config_patch: configPatch.default({}), expected_effect: z.string() })),
  caveats: z.array(z.string()).default([]),
});

const SYSTEM = `You are a QNX real-time performance engineer. You receive JSON statistics from Jitterbug: a periodic task's wake-up latency
("wake") and a native MsgSend/MsgReceive/MsgReply round trip ("rtt") on QNX 8.0 under a configurable load, plus the scheduling
configuration and a CI gate result. Explain WHY deadlines slipped (or why the run passes) and propose concrete scheduling changes.
Reply with ONE JSON object only, no markdown:
{"summary": string, "findings": [{"severity": "critical"|"warning"|"info", "title": string, "detail": string, "evidence": object}],
 "suggestions": [{"title": string, "rationale": string, "config_patch": object (subset of RunConfig: policy, priority 1-63, mlockall,
 runmask, stress{priority,policy,threads}, period_us, payload_bytes, workload), "expected_effect": string}], "caveats": [string]}
Use microseconds ("us"). Never invent numbers that are not in the input. If the target kind is "simulated", say the numbers are synthetic.`;

function stripRun(r: Run) {
  const { timeline: _t, ...rest } = r;
  return rest;
}

export async function openAiExplain(cfg: OpenAiConfig, run: Run, compareTo: Run | null, draft: Explanation): Promise<Explanation> {
  if (!cfg.baseUrl || !cfg.model) throw new Error('AI_BASE_URL and AI_MODEL must be set for the openai-compatible provider');
  const f = cfg.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 10000);
  try {
    const user = { run: stripRun(run), compare_to: compareTo ? stripRun(compareTo) : null, rule_based_draft: { summary: draft.summary, findings: draft.findings, suggestions: draft.suggestions } };
    const res = await f(`${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
      body: JSON.stringify({ model: cfg.model, temperature: 0.2, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(user) }] }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body: any = await res.json();
    let content: string = body?.choices?.[0]?.message?.content ?? '';
    content = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const parsed = LlmExplanationSchema.parse(JSON.parse(content));
    return { ...draft, provider: 'openai-compatible', model: cfg.model, summary: parsed.summary, findings: parsed.findings,
      suggestions: parsed.suggestions as Explanation['suggestions'], caveats: parsed.caveats.length ? parsed.caveats : draft.caveats };
  } finally { clearTimeout(timer); }
}
