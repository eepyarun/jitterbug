#!/usr/bin/env node
// Smoke test: boots the collector in simulated mode (and live mode against the standalone simulated probe), exercises every
// endpoint + the SSE stream, checks response shapes against docs/MOCK_DATA.json, and checks CLI gate exit codes.
// Usage: node smoke_test.mjs   (from backend/; needs `npm install` done; takes ~1 minute)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MOCK = JSON.parse(readFileSync(join(HERE, '..', 'docs', 'MOCK_DATA.json'), 'utf8'));
const TSX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const results = [];
const children = [];
let failures = 0;

function check(name, cond, extra = '') {
  results.push([cond ? 'PASS' : 'FAIL', name, extra]);
  if (!cond) failures++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
}

function freePort() {
  return new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

/** Structural comparison against a MOCK_DATA example: same keys, same JSON types (null on either side is accepted). */
const OPTIONAL_KEYS = new Set(['note', 'error', 'wake', 'rtt']);
function shapeDiff(actual, example, path = '$') {
  if (actual === null || example === null) return [];
  const ta = Array.isArray(actual) ? 'array' : typeof actual, te = Array.isArray(example) ? 'array' : typeof example;
  if (ta !== te) return [`${path}: type ${ta} != ${te}`];
  if (ta === 'array') {
    if (example.length === 0 || actual.length === 0) return [];
    return actual.slice(0, 5).flatMap((x, i) => shapeDiff(x, example[0], `${path}[${i}]`));
  }
  if (ta !== 'object') return [];
  const out = [];
  const ka = Object.keys(actual), ke = Object.keys(example);
  for (const k of ke) if (!ka.includes(k) && !OPTIONAL_KEYS.has(k)) out.push(`${path}.${k}: missing`);
  for (const k of ka) if (!ke.includes(k) && !OPTIONAL_KEYS.has(k)) out.push(`${path}.${k}: unexpected`);
  for (const k of ka) if (ke.includes(k)) out.push(...shapeDiff(actual[k], example[k], `${path}.${k}`));
  return out;
}
function shapeCheck(name, actual, example) {
  const d = shapeDiff(actual, example);
  check(`shape ${name} matches MOCK_DATA`, d.length === 0, d.slice(0, 3).join('; '));
}

function startServer(env, label) {
  const child = spawn(TSX, ['tsx', 'src/server.ts'], { cwd: HERE, env: { ...process.env, LOG_LEVEL: 'warn', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  child.on('exit', (c) => { if (c && c !== 0 && !child.killedByUs) console.log(`[${label}] exited ${c}\n${log}`); });
  return child;
}

async function waitHealthy(base, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) return true; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function j(method, url, body, headers = {}) {
  const r = await fetch(url, { method, headers: body !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: r.status, data, headers: r.headers };
}

async function readSse(url, maxMs = 30000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), maxMs);
  const res = await fetch(url, { signal: ctrl.signal });
  const out = { status: res.status, headers: res.headers, events: [], raw: '' };
  const dec = new TextDecoder();
  let buf = '';
  try {
    for await (const chunk of res.body) {
      const s = dec.decode(chunk, { stream: true });
      out.raw += s; buf += s;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const id = /^id: (.*)$/m.exec(block)?.[1], ev = /^event: (.*)$/m.exec(block)?.[1], data = /^data: (.*)$/m.exec(block)?.[1];
        if (ev && data) out.events.push({ id: Number(id), event: ev, data: JSON.parse(data) });
      }
    }
  } catch (e) { if (e.name !== 'AbortError') throw e; out.aborted = true; }
  clearTimeout(t);
  return out;
}

function cli(args, env = {}) {
  const r = spawnSync(TSX, ['tsx', 'src/cli/gate.ts', ...args], { cwd: HERE, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 90000 });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

const R = MOCK.responses;
const mockRun = MOCK.runs.run_a1f3c9d2;

async function simulatedSuite(dataDir) {
  const port = await freePort(), tport = await freePort();
  const base = `http://127.0.0.1:${port}`;
  startServer({ PORT: String(port), TARGET_PORT: String(tport), DATA_DIR: dataDir, SEED_DEMO_RUNS: 'true', TARGET_HOST: '', MOCK_TARGET: 'false', AI_PROVIDER: 'mock' }, 'sim');
  check('server boots in simulated mode', await waitHealthy(base));

  const h = await j('GET', `${base}/api/health`);
  check('GET /api/health 200, mode=simulated, 4 seeded runs', h.status === 200 && h.data.mode === 'simulated' && h.data.store.runs === 4 && h.data.target_connected === true);
  check('CORS header on JSON responses', h.headers.get('access-control-allow-origin') === 'http://localhost:3000');
  shapeCheck('GET /api/health', h.data, R['GET /api/health']['200']);
  const pre = await fetch(`${base}/api/runs`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'POST' } });
  check('CORS preflight 204', pre.status === 204 && pre.headers.get('access-control-allow-methods')?.includes('POST'));

  const t = await j('GET', `${base}/api/target`);
  check('GET /api/target 200 simulated + connected', t.status === 200 && t.data.kind === 'simulated' && t.data.connected === true && t.data.busy === false);
  shapeCheck('GET /api/target (simulated)', t.data, R['GET /api/target']['200_simulated']);

  const o = await j('GET', `${base}/api/options`);
  const { scenarios: _s, ...expOpts } = R['GET /api/options']['200'];
  const { scenarios, ...gotOpts } = o.data;
  check('GET /api/options equals MOCK_DATA (scenarios=[])', o.status === 200 && JSON.stringify(gotOpts) === JSON.stringify(expOpts) && Array.isArray(scenarios) && scenarios.length === 0);

  const l = await j('GET', `${base}/api/runs`);
  check('GET /api/runs equals MOCK_DATA list for the seeded store', l.status === 200 && JSON.stringify(l.data) === JSON.stringify(R['GET /api/runs']['200']));
  const lf = await j('GET', `${base}/api/runs?workload=idle&limit=1`);
  check('GET /api/runs filters + paging', lf.status === 200 && lf.data.total === 1 && lf.data.items[0].id === 'run_c5d20e87' && lf.data.limit === 1);
  const l422 = await j('GET', `${base}/api/runs?limit=500`);
  check('GET /api/runs 422', l422.status === 422 && l422.data.error.code === 'VALIDATION_FAILED');
  shapeCheck('GET /api/runs 422', l422.data, R['GET /api/runs']['422']);

  const g = await j('GET', `${base}/api/runs/run_a1f3c9d2`);
  check('GET /api/runs/:id 200 equals seeded run', g.status === 200 && JSON.stringify(g.data) === JSON.stringify(mockRun));
  const g404 = await j('GET', `${base}/api/runs/run_deadbeef`);
  check('GET /api/runs/:id 404 body equals MOCK_DATA', g404.status === 404 && JSON.stringify(g404.data) === JSON.stringify(R['GET /api/runs/:id']['404']));

  const cmp = await j('GET', `${base}/api/compare?a=run_a1f3c9d2&b=run_7be04d11`);
  check('GET /api/compare 200 equals MOCK_DATA comparison', cmp.status === 200 && JSON.stringify(cmp.data) === JSON.stringify(MOCK.comparisons['run_a1f3c9d2|run_7be04d11']));
  const c422 = await j('GET', `${base}/api/compare?a=run_a1f3c9d2&b=run_a1f3c9d2`);
  check('GET /api/compare 422 body equals MOCK_DATA', c422.status === 422 && JSON.stringify(c422.data) === JSON.stringify(R['GET /api/compare']['422']));
  const c404 = await j('GET', `${base}/api/compare?a=run_a1f3c9d2&b=run_deadbeef`);
  check('GET /api/compare 404', c404.status === 404 && c404.data.error.code === 'RUN_NOT_FOUND');

  const ex = await j('POST', `${base}/api/explain`, { run_id: 'run_a1f3c9d2', compare_to: 'run_7be04d11' });
  const expEx = MOCK.explanations['run_a1f3c9d2|run_7be04d11'];
  check('POST /api/explain (pair) equals MOCK_DATA except generated_at', ex.status === 200 && JSON.stringify({ ...ex.data, generated_at: expEx.generated_at }) === JSON.stringify(expEx));
  const ex1 = await j('POST', `${base}/api/explain`, { run_id: 'run_a1f3c9d2' });
  check('POST /api/explain (single) provider=mock with critical finding + FIFO/60 suggestion',
    ex1.status === 200 && ex1.data.provider === 'mock' && ex1.data.findings[0].severity === 'critical' && ex1.data.suggestions[0].config_patch.priority === 60);
  const ex422 = await j('POST', `${base}/api/explain`, {});
  check('POST /api/explain 422 body equals MOCK_DATA', ex422.status === 422 && JSON.stringify(ex422.data) === JSON.stringify(R['POST /api/explain']['422']));
  const ex404 = await j('POST', `${base}/api/explain`, { run_id: 'run_deadbeef' });
  check('POST /api/explain 404', ex404.status === 404 && ex404.data.error.code === 'RUN_NOT_FOUND');

  const rg = await j('POST', `${base}/api/runs/run_a1f3c9d2/gate`, { wake_budget_us: 5000, rtt_budget_us: 5000 });
  check('POST /api/runs/:id/gate 200 (seeded run, histogram fallback)', rg.status === 200 && rg.data.config.wake_budget_us === 5000 && rg.data.rules.length === 6);
  shapeCheck('POST /api/runs/:id/gate', rg.data, R['POST /api/runs/:id/gate']['200']);
  const rg422 = await j('POST', `${base}/api/runs/run_a1f3c9d2/gate`, { wake_budget_us: -1 });
  check('POST /api/runs/:id/gate 422 body equals MOCK_DATA', rg422.status === 422 && JSON.stringify(rg422.data) === JSON.stringify(R['POST /api/runs/:id/gate']['422']));
  const rg404 = await j('POST', `${base}/api/runs/run_deadbeef/gate`, {});
  check('POST /api/runs/:id/gate 404', rg404.status === 404);

  const st409 = await j('POST', `${base}/api/runs/run_a1f3c9d2/stop`);
  check('POST /api/runs/:id/stop 409 body equals MOCK_DATA', st409.status === 409 && JSON.stringify(st409.data) === JSON.stringify(R['POST /api/runs/:id/stop']['409']));
  const st404 = await j('POST', `${base}/api/runs/run_deadbeef/stop`);
  check('POST /api/runs/:id/stop 404', st404.status === 404 && st404.data.error.code === 'RUN_NOT_FOUND');

  const p422 = await j('POST', `${base}/api/runs`, { config: { priority: 300 } });
  check('POST /api/runs 422 body equals MOCK_DATA', p422.status === 422 && JSON.stringify(p422.data) === JSON.stringify(R['POST /api/runs']['422']));
  const p404 = await j('POST', `${base}/api/runs`, { gate: { baseline_run_id: 'run_00000000' } });
  check('POST /api/runs 404 body equals MOCK_DATA', p404.status === 404 && JSON.stringify(p404.data) === JSON.stringify(R['POST /api/runs']['404']));

  // ---- live run with SSE (demo step 1-3)
  const p = await j('POST', `${base}/api/runs`, { ...R['POST /api/runs']['request_example'], config: { workload: 'cpu_stress', duration_s: 5 } });
  check('POST /api/runs 202 status=starting', p.status === 202 && p.data.status === 'starting' && p.data.metrics === null && p.data.timeline.length === 0);
  shapeCheck('POST /api/runs 202', p.data, R['POST /api/runs']['202']);
  const id = p.data.id;
  const p409 = await j('POST', `${base}/api/runs`, {});
  check('POST /api/runs 409 while active', p409.status === 409 && p409.data.error.code === 'RUN_ALREADY_ACTIVE' && p409.data.error.details.active_run_id === id);
  const busy = await j('GET', `${base}/api/target`);
  check('GET /api/target busy=true during run', busy.data.busy === true && busy.data.connected === true);
  const sse = await readSse(`${base}/api/runs/${id}/stream`);
  check('SSE content-type + CORS', (sse.headers.get('content-type') ?? '').startsWith('text/event-stream') && sse.headers.get('access-control-allow-origin') === 'http://localhost:3000');
  const types = sse.events.map((e) => e.event);
  check('SSE first event is snapshot', types[0] === 'snapshot');
  check('SSE has window, histogram, spike events', ['window', 'histogram', 'spike'].every((x) => types.includes(x)), [...new Set(types)].join(','));
  check('SSE ends with gate then completed and closes', types.at(-2) === 'gate' && types.at(-1) === 'completed' && !sse.aborted);
  check('SSE envelope: data.type == event, data.seq == id, run_id', sse.events.every((e) => e.data.type === e.event && e.data.seq === e.id && e.data.run_id === id));
  const ex1ev = (name) => MOCK.stream_replays.run_a1f3c9d2.events.find((e) => e.event === name).data;
  for (const name of ['window', 'histogram', 'spike', 'gate', 'completed']) {
    const ev = sse.events.find((e) => e.event === name);
    if (ev) shapeCheck(`SSE ${name} event`, ev.data, ex1ev(name));
  }
  const fin = await j('GET', `${base}/api/runs/${id}`);
  check('GET /api/runs/:id after run: completed, gate FAIL (default RR@10 under CPU stress)', fin.data.status === 'completed' && fin.data.gate?.passed === false);
  shapeCheck('GET /api/runs/:id (live-produced run)', fin.data, R['GET /api/runs/:id']['200_running']);
  check('stored run counts: 5000 samples per metric, 20 windows, 10 spikes', fin.data.samples.wake === 5000 && fin.data.samples.rtt === 5000 && fin.data.timeline.length === 20 && fin.data.spikes.length === 10);
  const sse2 = await readSse(`${base}/api/runs/${id}/stream`, 5000);
  check('SSE for a finished run = snapshot + completed', JSON.stringify(sse2.events.map((e) => e.event)) === '["snapshot","completed"]');
  const rgLive = await j('POST', `${base}/api/runs/${id}/gate`, { wake_budget_us: 100000, rtt_budget_us: 100000, hard_limit_multiplier: 1 });
  check('POST /api/runs/:id/gate on a live run recounts from raw samples -> PASS at huge budgets', rgLive.status === 200 && rgLive.data.passed === true);

  // ---- suggested config (demo step 5) with baseline
  const p2 = await j('POST', `${base}/api/runs`, { label: 'Suggested · FIFO', config: { ...ex1.data.suggestions[0].config_patch, duration_s: 5 }, gate: { baseline_run_id: id } });
  const sse3 = await readSse(`${base}/api/runs/${p2.data.id}/stream`);
  const r2 = sse3.events.at(-1)?.data.run;
  check('suggested FIFO@60 run completes with GATE PASS (8 rules incl. baseline)', r2?.status === 'completed' && r2.gate.passed === true && r2.gate.rules.length === 8);
  const cmp2 = await j('GET', `${base}/api/compare?a=${id}&b=${p2.data.id}`);
  check('compare A->B: winner b, wake p99.9 >= 5x lower', cmp2.status === 200 && cmp2.data.verdict.winner === 'b' && cmp2.data.metrics.wake.p999_us.a >= 5 * cmp2.data.metrics.wake.p999_us.b, cmp2.data.verdict?.headline);

  // ---- stop (E2)
  const p3 = await j('POST', `${base}/api/runs`, { config: { duration_s: 30 } });
  await new Promise((r) => setTimeout(r, 2500));
  const d409 = await j('DELETE', `${base}/api/runs/${p3.data.id}`);
  check('DELETE /api/runs/:id 409 while active', d409.status === 409 && d409.data.error.code === 'RUN_ACTIVE');
  const sseP = readSse(`${base}/api/runs/${p3.data.id}/stream`);
  await new Promise((r) => setTimeout(r, 300));
  const st = await j('POST', `${base}/api/runs/${p3.data.id}/stop`);
  check('POST /api/runs/:id/stop 202 status=stopping', st.status === 202 && st.data.status === 'stopping');
  shapeCheck('POST /api/runs/:id/stop 202', st.data, R['POST /api/runs/:id/stop']['202']);
  const s4 = await sseP;
  const last = s4.events.at(-1);
  check('stopped run ends aborted with partial data + gate', last?.event === 'aborted' && last.data.run.samples.wake > 1000 && last.data.run.gate !== null);
  check('SSE status events stopping', s4.events.some((e) => e.event === 'status' && e.data.state === 'stopping'));

  const d = await j('DELETE', `${base}/api/runs/${p3.data.id}`);
  check('DELETE /api/runs/:id 204 empty', d.status === 204 && d.data === null);
  const d404 = await j('DELETE', `${base}/api/runs/${p3.data.id}`);
  check('DELETE /api/runs/:id 404', d404.status === 404);
  const s404 = await j('GET', `${base}/api/runs/run_deadbeef/stream`);
  check('GET /api/runs/:id/stream 404 JSON', s404.status === 404 && s404.data.error.code === 'RUN_NOT_FOUND');
  const l2 = await j('GET', `${base}/api/runs`);
  check('history newest-first includes new runs', l2.data.total === 6);
  return base;
}

async function liveSuite(dataDir) {
  // live mode against the standalone simulated probe (exercises the real TCP target client path)
  const pport = await freePort(), port = await freePort();
  const probe = spawn(TSX, ['tsx', 'src/sim/fake-probe-main.ts'], { cwd: HERE, env: { ...process.env, TARGET_PORT: String(pport) }, stdio: 'ignore' });
  children.push(probe);
  await new Promise((r) => setTimeout(r, 2500));
  const base = `http://127.0.0.1:${port}`;
  startServer({ PORT: String(port), TARGET_HOST: '127.0.0.1', TARGET_PORT: String(pport), DATA_DIR: dataDir, SEED_DEMO_RUNS: 'true' }, 'live');
  check('server boots in live mode', await waitHealthy(base));
  const h = await j('GET', `${base}/api/health`);
  check('live mode: health mode=live, no seeding', h.data.mode === 'live' && h.data.store.runs === 0);
  const p = await j('POST', `${base}/api/runs`, { preset: 'tuned-fifo60', config: { duration_s: 5 } });
  const sse = await readSse(`${base}/api/runs/${p.data.id}/stream`);
  check('live mode run over TCP completes', sse.events.at(-1)?.event === 'completed', `${sse.events.length} events`);

  // live mode, target down (E3)
  const dead = await freePort(), port2 = await freePort();
  const base2 = `http://127.0.0.1:${port2}`;
  startServer({ PORT: String(port2), TARGET_HOST: '127.0.0.1', TARGET_PORT: String(dead), DATA_DIR: dataDir + '-down' }, 'down');
  check('server boots with target down', await waitHealthy(base2));
  const t = await j('GET', `${base2}/api/target`);
  check('GET /api/target unreachable -> 200 connected=false, nulls, error', t.status === 200 && t.data.connected === false && t.data.os === null && t.data.error?.code === 'TARGET_UNREACHABLE');
  shapeCheck('GET /api/target (unreachable)', t.data, R['GET /api/target']['200_unreachable']);
  const p503 = await j('POST', `${base2}/api/runs`, {});
  check('POST /api/runs 503 TARGET_UNREACHABLE, no run created', p503.status === 503 && p503.data.error.code === 'TARGET_UNREACHABLE' && (await j('GET', `${base2}/api/runs`)).data.total === 0);
  shapeCheck('POST /api/runs 503', p503.data, R['POST /api/runs']['503']);
}

function cliSuite(dataDir) {
  const env = { DATA_DIR: dataDir, TARGET_HOST: '' };
  const out = join(dataDir, 'report.json');
  const fail = cli(['--preset', 'default-rr10', '--workload', 'cpu_stress', '--duration-s', '5', '--out', out], env);
  check('CLI default-rr10 cpu_stress -> exit 1, GATE: FAIL', fail.code === 1 && /^GATE: FAIL/m.test(fail.stdout), `exit ${fail.code}`);
  const lines = fail.stdout.trim().split('\n');
  check('CLI last line before report: starts with GATE:', /^GATE: (PASS|FAIL)/.test(lines.at(-2) ?? '') && /^report: /.test(lines.at(-1) ?? ''));
  const pass = cli(['--preset', 'tuned-fifo60', '--workload', 'cpu_stress', '--duration-s', '5', '--baseline', out, '--out', out + '2'], env);
  check('CLI tuned-fifo60 cpu_stress (+baseline report) -> exit 0, GATE: PASS', pass.code === 0 && /^GATE: PASS: all 8 rules satisfied/m.test(pass.stdout), `exit ${pass.code}`);
  const bad = cli(['--priority', '300'], env);
  check('CLI --priority 300 -> exit 2 with contract message', bad.code === 2 && bad.stderr.includes('error VALIDATION_FAILED: --priority must be an integer between 1 and 63'));
  const unk = cli(['--baseline', 'run_00000000'], env);
  check('CLI unknown baseline -> exit 2', unk.code === 2);
  const unreach = cli(['--target', '127.0.0.1:1'], env);
  check('CLI unreachable --target -> exit 3', unreach.code === 3 && unreach.stderr.includes('error TARGET_UNREACHABLE: cannot reach the QNX probe at 127.0.0.1:1'));
  const lost = cli(['--duration-s', '5', '--out', out + '3'], { ...env, SIM_FAULT: 'drop:1500' });
  check('CLI connection lost mid-run -> exit 4', lost.code === 4, `exit ${lost.code}`);
  const js = cli(['--preset', 'tuned-fifo60', '--duration-s', '5', '--json', '--out', out + '4'], env);
  let parsed = null; try { parsed = JSON.parse(js.stdout); } catch { /* */ }
  check('CLI --json prints the final Run JSON', js.code === 0 && parsed?.status === 'completed');
  if (parsed) shapeCheck('CLI json_report', parsed, MOCK.runs.run_7be04d11);
}

async function serverCliSuite(base, dataDir) {
  const r = cli(['--server', base, '--preset', 'tuned-fifo60', '--duration-s', '5', '--out', join(dataDir, 'srv.json')], { DATA_DIR: dataDir });
  check('CLI --server mode -> exit 0 via REST + SSE', r.code === 0 && /GATE: PASS/.test(r.stdout), `exit ${r.code}`);
}

// The C probe built with the Linux host shim (not QNX) must speak wire protocol v1 to the real collector code path.
async function cProbeSuite(dir) {
  if (process.platform === 'win32' || spawnSync('cc', ['--version']).status !== 0) { console.log('SKIP C host-shim probe suite (no cc)'); return; }
  const b = spawnSync('bash', ['target/scripts/build.sh'], { cwd: HERE, env: { ...process.env, HOST_SHIM: '1' }, encoding: 'utf8' });
  check('C sources compile with the host shim (cc)', b.status === 0, b.stderr.slice(-400));
  if (b.status !== 0) return;
  const port = await freePort();
  const p = spawn(join(HERE, 'target/build/host/jitterbug-probe'), ['--port', String(port), '--bindir', join(HERE, 'target/build/host'), '--no-resmgr'],
    { env: { ...process.env, RTJ_SHIM_ALLOW_NONRT: '1' }, stdio: 'ignore' });
  children.push(p);
  await new Promise((r) => setTimeout(r, 400));
  const out = join(dir, 'cprobe.json');
  const r = cli(['--target', `127.0.0.1:${port}`, '--duration-s', '5', '--out', out]);
  let run = null; try { run = JSON.parse(readFileSync(out, 'utf8')); } catch { /* */ }
  check('CLI against the C host-shim probe -> run completed with ~5000 wake + rtt samples (exit 0/1)',
    (r.code === 0 || r.code === 1) && run?.status === 'completed' && run.samples.wake >= 4900 && run.samples.rtt >= 4900 && run.target.kind === 'simulated',
    `exit ${r.code} ${r.stderr.slice(-300)}`);
  if (run) shapeCheck('C-probe run', run, MOCK.runs.run_a1f3c9d2);
  p.kill('SIGTERM');
}

const tmp = mkdtempSync(join(tmpdir(), 'rtj-smoke-'));
const t0 = Date.now();
try {
  const base = await simulatedSuite(join(tmp, 'sim'));
  await serverCliSuite(base, join(tmp, 'cli'));
  await liveSuite(join(tmp, 'live'));
  cliSuite(join(tmp, 'cli'));
  await cProbeSuite(join(tmp, 'cli'));
} catch (e) {
  check('smoke test crashed', false, e.stack);
} finally {
  for (const c of children) { c.killedByUs = true; c.kill('SIGTERM'); }
  await new Promise((r) => setTimeout(r, 500));
  rmSync(tmp, { recursive: true, force: true });
}
const passed = results.filter((r) => r[0] === 'PASS').length;
console.log(`\nSMOKE ${failures === 0 ? 'OK' : 'FAILED'}: ${passed}/${results.length} checks passed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failures === 0 ? 0 : 1);
