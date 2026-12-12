import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { VERSION } from '../paths.js';
import { isoNow } from '../util.js';

export function registerHealth(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/health', async () => {
    let connected: boolean;
    if (ctx.cfg.mode === 'simulated') connected = ctx.fakeProbe !== null;
    else {
      const c = ctx.manager.cachedConnected();
      connected = c ?? false;
      void ctx.manager.targetStatus().catch(() => {}); // refresh the cache in the background; health never blocks
    }
    return {
      status: 'ok', version: VERSION, mode: ctx.cfg.mode, time: isoNow(), uptime_s: Math.floor((Date.now() - ctx.startedAt) / 1000),
      target_connected: connected, ai_provider: ctx.cfg.aiProvider, store: { runs: ctx.store.count() },
    };
  });
}
