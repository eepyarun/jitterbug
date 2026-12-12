import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { explain } from '../src/ai/explain.js';
import { MOCK_DATA_PATH } from '../src/paths.js';
import { Explanation } from '../src/schemas.js';

const mock = JSON.parse(readFileSync(MOCK_DATA_PATH, 'utf8'));
const run = mock.runs.run_a1f3c9d2;
const cfg = { aiProvider: 'openai-compatible' as const, aiBaseUrl: 'http://llm.invalid/v1', aiApiKey: 'k', aiModel: 'm' };

describe('AI explain providers', () => {
  it('falls back to rules when the provider errors', async () => {
    const f = (async () => { throw new Error('boom'); }) as unknown as typeof fetch;
    const e = await explain(cfg, run, null, () => {}, f);
    expect(e.provider).toBe('fallback-rules');
    expect(e.summary).toBe(mock.explanations.run_a1f3c9d2.summary);
    Explanation.parse(e);
  });
  it('falls back on invalid JSON from the model', async () => {
    const f = (async () => new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), { status: 200 })) as typeof fetch;
    expect((await explain(cfg, run, null, () => {}, f)).provider).toBe('fallback-rules');
  });
  it('uses a valid model answer', async () => {
    const answer = { summary: 'LLM says hi', findings: [{ severity: 'critical', title: 't', detail: 'd', evidence: { x: 1 } }],
      suggestions: [{ title: 's', rationale: 'r', config_patch: { policy: 'SCHED_FIFO', priority: 60, bogus: 1 }, expected_effect: 'e' }], caveats: [] };
    let sent: any;
    const f = (async (_u: string, init: RequestInit) => { sent = JSON.parse(init.body as string); return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 }); }) as unknown as typeof fetch;
    const e = await explain(cfg, run, null, () => {}, f);
    expect(e.provider).toBe('openai-compatible');
    expect(e.model).toBe('m');
    expect(e.summary).toBe('LLM says hi');
    expect(e.suggestions[0].config_patch).toEqual({ policy: 'SCHED_FIFO', priority: 60 });
    expect(JSON.parse(sent.messages[1].content).run.timeline).toBeUndefined();
    Explanation.parse(e);
  });
  it('mock provider by default', async () => {
    expect((await explain({ ...cfg, aiProvider: 'mock' }, run, null)).provider).toBe('mock');
  });
});
