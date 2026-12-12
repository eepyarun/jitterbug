// Contract tests: every MOCK_DATA response parses with the matching zod schema; compare/explain/summary logic reproduces MOCK_DATA.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as S from '../src/schemas.js';
import { MOCK_DATA_PATH } from '../src/paths.js';
import { compareRuns, toSummary } from '../src/collector/summary.js';
import { optionsBody } from '../src/collector/options.js';
import { mockExplain } from '../src/ai/providers/mock.js';
import type { Run } from '../src/types.js';
import type { ZodTypeAny } from 'zod';

const mock = JSON.parse(readFileSync(MOCK_DATA_PATH, 'utf8'));
const R = mock.responses;
const runs = mock.runs as Record<string, Run>;

function resolveLookup(v: any): any[] {
  if (v && typeof v === 'object' && '$lookup' in v) return Object.values(mock[v.$lookup]);
  return [v];
}

const map: Record<string, Record<string, ZodTypeAny | null>> = {
  'GET /api/health': { '200': S.Health },
  'GET /api/target': { '200': S.Target, '200_simulated': S.Target, '200_unreachable': S.Target },
  'GET /api/options': { '200': S.Options },
  'GET /api/runs': { '200': S.RunList, '422': S.ErrorBody },
  'POST /api/runs': { request_example: null, '202': S.Run, '404': S.ErrorBody, '409': S.ErrorBody, '422': S.ErrorBody, '503': S.ErrorBody },
  'GET /api/runs/:id': { '200': S.Run, '200_running': S.Run, '404': S.ErrorBody },
  'DELETE /api/runs/:id': { '204': null, '404': S.ErrorBody, '409': S.ErrorBody },
  'POST /api/runs/:id/stop': { '202': S.Run, '404': S.ErrorBody, '409': S.ErrorBody },
  'GET /api/runs/:id/stream': { '200': null, '404': S.ErrorBody },
  'POST /api/runs/:id/gate': { request_example: null, '200': S.GateResult, '404': S.ErrorBody, '409': S.ErrorBody, '422': S.ErrorBody },
  'GET /api/compare': { '200': S.Comparison, '404': S.ErrorBody, '422': S.ErrorBody },
  'POST /api/explain': { request_example: null, '200': S.Explanation, '404': S.ErrorBody, '409': S.ErrorBody, '422': S.ErrorBody },
};

describe('every MOCK_DATA responses entry parses with its schema', () => {
  it('covers all endpoints and statuses', () => {
    expect(Object.keys(R).sort()).toEqual(Object.keys(map).sort());
    for (const k of Object.keys(R)) expect(Object.keys(R[k]).sort()).toEqual(Object.keys(map[k]).sort());
  });
  for (const [ep, statuses] of Object.entries(map)) {
    for (const [st, schema] of Object.entries(statuses)) {
      if (!schema) continue;
      it(`${ep} ${st}`, () => { for (const body of resolveLookup(R[ep][st])) S && expect(() => schema.parse(body)).not.toThrow(); });
    }
  }
  it('runs, stream replays and cli json_report', () => {
    for (const r of Object.values(runs)) S.Run.parse(r);
    for (const rep of Object.values<any>(mock.stream_replays)) for (const ev of rep.events) {
      S.SseEvent.parse(ev.data);
      expect(ev.data.type).toBe(ev.event);
      expect(ev.data.seq).toBe(ev.id);
    }
  });
});

describe('backend logic reproduces MOCK_DATA', () => {
  it('GET /api/options (except scenarios, which is [] outside USE_MOCK)', () => {
    const { scenarios: _s, ...expected } = R['GET /api/options']['200'];
    const { scenarios, ...actual } = optionsBody();
    expect(actual).toEqual(expected);
    expect(scenarios).toEqual([]);
  });
  it('RunSummary list headlines', () => {
    for (const item of R['GET /api/runs']['200'].items) expect(toSummary(runs[item.id])).toEqual(item);
  });
  for (const key of Object.keys(mock.comparisons)) {
    it(`compare ${key}`, () => {
      const [a, b] = key.split('|');
      expect(compareRuns(runs[a], runs[b])).toEqual(mock.comparisons[key]);
    });
  }
  for (const key of Object.keys(mock.explanations)) {
    it(`rule-based explanation ${key}`, () => {
      const [a, b] = key.split('|');
      const got = mockExplain(runs[a], b ? runs[b] : null);
      const exp = mock.explanations[key];
      expect({ ...got, generated_at: exp.generated_at }).toEqual(exp);
    });
  }
});
