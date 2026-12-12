import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';

export function registerTarget(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/target', async () => ctx.manager.targetStatus());
}
