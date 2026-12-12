// Fastify app factory: CORS, JSON errors, routes. server.ts boots it; tests build it in-process.
import Fastify, { FastifyInstance } from 'fastify';
import type { AppConfig } from './config.js';
import { ApiError } from './errors.js';
import { RunStore } from './store/run-store.js';
import { RunManager, TargetEndpoint } from './collector/run-manager.js';
import { FakeProbe } from './sim/fake-probe.js';
import { registerHealth } from './routes/health.js';
import { registerTarget } from './routes/target.js';
import { registerOptions } from './routes/options.js';
import { registerRuns } from './routes/runs.js';
import { registerStream } from './routes/stream.js';
import { registerCompare } from './routes/compare.js';
import { registerExplain } from './routes/explain.js';

export interface AppContext {
  cfg: AppConfig;
  store: RunStore;
  manager: RunManager;
  fakeProbe: FakeProbe | null;
  endpoint: () => TargetEndpoint;
  startedAt: number;
}

export interface BuildOptions { logger?: boolean; simSpeed?: number; simPort?: number }

export async function buildApp(cfg: AppConfig, opts: BuildOptions = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: cfg.logLevel },
    bodyLimit: 1024 * 1024,
  });
  const log = (level: 'info' | 'warn' | 'error', msg: string) => app.log[level](msg);

  // --- store
  const store = new RunStore({ dataDir: cfg.dataDir, log: (m) => log('warn', m) });
  store.load();
  if (cfg.mode === 'simulated' && cfg.seedDemoRuns && store.count() === 0) {
    const n = store.seedFromMock();
    if (n) log('info', `seeded ${n} demo runs from docs/MOCK_DATA.json into ${store.dir}`);
  }

  // --- target: simulated probe in-process (same wire protocol) or a real QNX probe
  let fakeProbe: FakeProbe | null = null;
  let endpoint: TargetEndpoint;
  if (cfg.mode === 'simulated') {
    fakeProbe = new FakeProbe({ host: '127.0.0.1', port: opts.simPort ?? cfg.targetPort, speed: opts.simSpeed ?? 1, log: (m) => log('warn', m) });
    const port = await fakeProbe.listen(true);
    endpoint = { mode: 'simulated', host: '127.0.0.1', port, kind: 'simulated' };
    log('info', `simulated QNX probe (SYNTHETIC data) listening on 127.0.0.1:${port}`);
  } else {
    endpoint = { mode: 'live', host: cfg.targetHost!, port: cfg.targetPort, kind: cfg.targetKind };
    log('info', `live mode: QNX probe expected at ${endpoint.host}:${endpoint.port}`);
  }
  const manager = new RunManager(store, () => endpoint, { log });
  const ctx: AppContext = { cfg, store, manager, fakeProbe, endpoint: () => endpoint, startedAt: Date.now() };

  // --- CORS on every response (including SSE, which copies these headers) + preflight
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Access-Control-Allow-Origin', cfg.corsOrigin);
    reply.header('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      reply.header('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'Content-Type, Last-Event-ID, Cache-Control');
      reply.header('Access-Control-Max-Age', '600');
      return reply.code(204).send();
    }
  });

  // --- JSON body parser that accepts an empty body (POST /stop etc.)
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const s = (body as string).trim();
    if (s === '') return done(null, undefined);
    try { done(null, JSON.parse(s)); } catch {
      done(new ApiError('VALIDATION_FAILED', 'request body is not valid JSON', { field: 'body' }), undefined);
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ApiError) return reply.code(err.status).send(err.toBody());
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      const code = e.statusCode === 404 ? 'NOT_FOUND' : 'VALIDATION_FAILED';
      return reply.code(e.statusCode === 404 ? 404 : 422).send({ error: { code, message: e.message, details: null } });
    }
    app.log.error(err);
    return reply.code(500).send({ error: { code: 'INTERNAL', message: e.message || 'internal error', details: null } });
  });
  app.setNotFoundHandler((req, reply) => {
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.url.split('?')[0]}`, details: null } });
  });

  // routes log at warn+ only (no per-request info lines: the UI polls and streams a lot)
  await app.register(async (r) => {
    registerHealth(r, ctx);
    registerTarget(r, ctx);
    registerOptions(r, ctx);
    registerRuns(r, ctx);
    registerStream(r, ctx);
    registerCompare(r, ctx);
    registerExplain(r, ctx);
  }, { logLevel: 'warn' });

  app.addHook('onClose', async () => {
    manager.shutdown();
    if (fakeProbe) await fakeProbe.close();
  });
  return { app, ctx };
}
