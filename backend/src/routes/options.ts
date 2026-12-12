import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { optionsBody } from '../collector/options.js';

export function registerOptions(app: FastifyInstance, _ctx: AppContext): void {
  const body = optionsBody();
  app.get('/api/options', async () => body);
}
