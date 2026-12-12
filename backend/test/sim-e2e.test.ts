// Simulated end-to-end: boot the app (simulated probe, wire protocol over TCP), start a run via REST, read SSE, assert terminal + stored run.
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import * as S from '../src/schemas.js';

let app: FastifyInstance;
let base = '';
let dataDir = '';

async function readSse(url: string, headers: Record<string, string> = {}, maxMs = 20000): Promise<any[]> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), maxMs);
  const res = await fetch(url, { signal: ctrl.signal, headers });
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');
  const events: any[] = [];
  const dec = new TextDecoder();
  let buf = '';
  try {
    for await (const chunk of res.body as any) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const id = /^id: (.*)$/m.exec(block)?.[1], ev = /^event: (.*)$/m.exec(block)?.[1], data = /^data: (.*)$/m.exec(block)?.[1];
        if (ev && data) events.push({ id: Number(id), event: ev, data: JSON.parse(data) });
      }
    }
  } catch (e) { if ((e as Error).name !== 'AbortError') throw e; }
  clearTimeout(t);
  return events;
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'rtj-e2e-'));
  const cfg = { ...loadConfig({ DATA_DIR: dataDir, SEED_DEMO_RUNS: 'true' } as any), port: 0 };
  ({ app } = await buildApp(cfg, { logger: false, simSpeed: 5, simPort: 0 }));
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as any).port}`;
});
afterAll(async () => { await app?.close(); rmSync(dataDir, { recursive: true, force: true }); });

describe('simulated end-to-end', () => {
  it('seeds demo runs and serves contract-shaped reads', async () => {
    S.Health.parse(await (await fetch(`${base}/api/health`)).json());
    const t = await (await fetch(`${base}/api/target`)).json();
    S.Target.parse(t);
    expect(t.kind).toBe('simulated');
    const list = await (await fetch(`${base}/api/runs`)).json();
    S.RunList.parse(list);
    expect(list.total).toBe(4);
  });

  it('runs a failing default RR@10 run with live SSE, then a passing FIFO@60 run with a baseline', async () => {
    const res = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'default-rr10', config: { workload: 'cpu_stress', duration_s: 5 } }) });
    expect(res.status).toBe(202);
    const run = await res.json();
    S.Run.parse(run);
    expect(run.status).toBe('starting');
    expect(run.label).toBe('Default (SCHED_RR, prio 10) · CPU stress');

    const dup = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(dup.status).toBe(409);
    expect((await dup.json()).error.details.active_run_id).toBe(run.id);

    const events = await readSse(`${base}/api/runs/${run.id}/stream`);
    for (const e of events) { S.SseEvent.parse(e.data); expect(e.data.type).toBe(e.event); expect(e.data.seq).toBe(e.id); }
    expect(events[0].event).toBe('snapshot');
    const types = events.map((e) => e.event);
    expect(types).toContain('window');
    expect(types).toContain('histogram');
    expect(types).toContain('spike');
    expect(types.slice(-2)).toEqual(['gate', 'completed']);
    const ids = events.slice(1).map((e) => e.id);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);

    const stored = await (await fetch(`${base}/api/runs/${run.id}`)).json();
    S.Run.parse(stored);
    expect(stored.status).toBe('completed');
    expect(stored.gate.passed).toBe(false);
    expect(stored.samples.wake).toBe(5000);
    expect(stored.timeline.length).toBe(20);
    expect(stored.spikes.length).toBe(10);
    expect(stored.metrics.wake.histogram.counts.reduce((a: number, b: number) => a + b, 0)).toBe(5000);
    expect(existsSync(join(dataDir, 'runs', `${run.id}.samples.json`))).toBe(true);

    // finished-run stream: snapshot + completed, then closes
    const again = await readSse(`${base}/api/runs/${run.id}/stream`, {}, 5000);
    expect(again.map((e) => e.event)).toEqual(['snapshot', 'completed']);

    // re-gate from raw samples
    const rg = await fetch(`${base}/api/runs/${run.id}/gate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wake_budget_us: 5000, rtt_budget_us: 5000 }) });
    expect(rg.status).toBe(200);
    const g = S.GateResult.parse(await rg.json());
    expect(g.rules.find((r) => r.id === 'wake.miss_ratio')!.actual).toBe(0);

    // tuned run with baseline = the failing run -> PASS
    const res2 = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'tuned-fifo60', config: { duration_s: 5 }, gate: { baseline_run_id: run.id } }) });
    expect(res2.status).toBe(202);
    const run2 = await res2.json();
    const ev2 = await readSse(`${base}/api/runs/${run2.id}/stream`);
    const final = ev2.at(-1)!;
    expect(final.event).toBe('completed');
    expect(final.data.run.gate.passed).toBe(true);
    expect(final.data.run.gate.rules.length).toBe(8);

    const cmp = await (await fetch(`${base}/api/compare?a=${run.id}&b=${run2.id}`)).json();
    S.Comparison.parse(cmp);
    expect(cmp.verdict.winner).toBe('b');
    expect(cmp.verdict.headline).toMatch(/^B vs A: wake p99\.9 -9\d\.\d% .*gate FAIL → PASS$/);

    const ex = await (await fetch(`${base}/api/explain`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ run_id: run.id }) })).json();
    S.Explanation.parse(ex);
    expect(ex.findings.some((f: any) => f.severity === 'critical')).toBe(true);
    expect(ex.suggestions[0].config_patch).toMatchObject({ policy: 'SCHED_FIFO', priority: 60 });

    const del = await fetch(`${base}/api/runs/${run2.id}`, { method: 'DELETE' });
    expect(del.status).toBe(204);
    expect((await fetch(`${base}/api/runs/${run2.id}`)).status).toBe(404);
  });

  it('stop -> aborted with partial data and a gate; Last-Event-ID replay', async () => {
    const run = await (await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { duration_s: 30 } }) })).json();
    await new Promise((r) => setTimeout(r, 1200));
    const replay = readSse(`${base}/api/runs/${run.id}/stream`, { 'Last-Event-ID': '1' });
    await new Promise((r) => setTimeout(r, 300));
    const del = await fetch(`${base}/api/runs/${run.id}`, { method: 'DELETE' });
    expect(del.status).toBe(409);
    const st = await fetch(`${base}/api/runs/${run.id}/stop`, { method: 'POST' });
    expect(st.status).toBe(202);
    expect((await st.json()).status).toBe('stopping');
    const events = await replay;
    expect(events[0].event).not.toBe('snapshot');
    expect(events[0].id).toBe(2);
    expect(events.at(-1)!.event).toBe('aborted');
    const r = events.at(-1)!.data.run;
    expect(r.status).toBe('aborted');
    expect(r.gate).not.toBeNull();
    expect(r.samples.wake).toBeGreaterThan(0);
    expect((await fetch(`${base}/api/runs/${run.id}/stop`, { method: 'POST' })).status).toBe(409);
  });

  it('error responses follow the contract', async () => {
    const post = (p: string, b: unknown) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const checks: [Promise<Response>, number, string][] = [
      [post('/api/runs', { config: { priority: 300 } }), 422, 'VALIDATION_FAILED'],
      [post('/api/runs', { config: { measure: [] } }), 422, 'VALIDATION_FAILED'],
      [post('/api/runs', { gate: { baseline_run_id: 'run_00000000' } }), 404, 'BASELINE_NOT_FOUND'],
      [fetch(`${base}/api/runs?limit=0`), 422, 'VALIDATION_FAILED'],
      [fetch(`${base}/api/runs/run_deadbeef`), 404, 'RUN_NOT_FOUND'],
      [fetch(`${base}/api/runs/run_deadbeef/stream`), 404, 'RUN_NOT_FOUND'],
      [fetch(`${base}/api/runs/run_deadbeef`, { method: 'DELETE' }), 404, 'RUN_NOT_FOUND'],
      [post('/api/runs/run_deadbeef/stop', {}), 404, 'RUN_NOT_FOUND'],
      [post('/api/runs/run_a1f3c9d2/stop', {}), 409, 'RUN_NOT_ACTIVE'],
      [post('/api/runs/run_a1f3c9d2/gate', { wake_budget_us: -1 }), 422, 'VALIDATION_FAILED'],
      [post('/api/runs/run_deadbeef/gate', {}), 404, 'RUN_NOT_FOUND'],
      [fetch(`${base}/api/compare?a=run_a1f3c9d2`), 422, 'VALIDATION_FAILED'],
      [fetch(`${base}/api/compare?a=run_a1f3c9d2&b=run_deadbeef`), 404, 'RUN_NOT_FOUND'],
      [post('/api/explain', {}), 422, 'VALIDATION_FAILED'],
      [post('/api/explain', { run_id: 'run_deadbeef' }), 404, 'RUN_NOT_FOUND'],
    ];
    for (const [p, status, code] of checks) {
      const r = await p;
      expect(r.status).toBe(status);
      const b = await r.json();
      S.ErrorBody.parse(b);
      expect(b.error.code).toBe(code);
    }
    const m = await (await post('/api/runs', { config: { priority: 300 } })).json();
    expect(m).toEqual({ error: { code: 'VALIDATION_FAILED', message: 'config.priority must be an integer between 1 and 63', details: { field: 'config.priority', value: 300 } } });
  });
});
