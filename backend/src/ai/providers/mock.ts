import type { Explanation, Run } from '../../types.js';
import { explainPair, explainRun } from '../rules.js';

/** provider "mock": deterministic rule-based text, no network. */
export function mockExplain(run: Run, compareTo: Run | null, provider: Explanation['provider'] = 'mock'): Explanation {
  const base = compareTo ? explainPair(run, compareTo) : explainRun(run);
  // key order as in API_CONTRACT / MOCK_DATA
  return { id: base.id, run_id: base.run_id, compare_to_run_id: base.compare_to_run_id, provider, model: null, generated_at: base.generated_at,
    summary: base.summary, findings: base.findings, suggestions: base.suggestions, caveats: base.caveats };
}
