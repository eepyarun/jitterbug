// Regression: GET /api/target while another client holds the probe (the probe serves one client at a time and answers
// a second connection with E_BUSY) must report the target as connected + busy, not as "unreachable ... E_BUSY".
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import * as S from '../src/schemas.js';

let app: FastifyInstance;
let ctx: AppContext;
let base = '';
let dataDir = '';

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'rtj-busy-'));
  const cfg = { ...loadConfig({ DATA_DIR: dataDir, SEED_DEMO_RUNS: 'false' } as any), port: 0 };
  ({ app, ctx } = await buildApp(cfg, { logger: false, simSpeed: 5, simPort: 0 }));
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = 'http://127.0.0.1:' + (app.server.address() as any).port;
});
afterAll(async () => { await app?.close(); rmSync(dataDir, { recursive: true, force: true }); });

function holdProbe(): Promise<Socket> {
  const ep = ctx.endpoint();
  return new Promise((resolve, reject) => {
    const s = connect({ host: ep.host, port: ep.port }, () => resolve(s));
    s.on('error', reject);
  });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('GET /api/target when the probe is held by another client', () => {
  it('reports connected + busy instead of unreachable when the handshake gets E_BUSY', async () => {
    const first = await (await fetch(base + '/api/target')).json();
    expect(first.connected).toBe(true);
    expect(first.busy).toBe(false);

    await sleep(600); // the first handshake's QUIT closes the probe connection after 200 ms
    const holder = await holdProbe();
    await sleep(100);
    await sleep(5100); // let the 5 s target cache expire so the backend really handshakes
    const busy = await (await fetch(base + '/api/target')).json();
    S.Target.parse(busy);
    expect(busy.connected).toBe(true);
    expect(busy.busy).toBe(true);
    expect(busy.error).toBeUndefined();
    expect(busy.hostname).toBe(first.hostname); // last known target info is kept

    holder.destroy();
    await sleep(5200);
    const after = await (await fetch(base + '/api/target')).json();
    expect(after.connected).toBe(true);
    expect(after.busy).toBe(false);
  }, 30000);
});
