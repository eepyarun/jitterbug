import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { ApiError, runNotFound } from '../errors.js';
import { compareRuns } from '../collector/summary.js';
import { TERMINAL_STATUSES } from '../types.js';

export function registerCompare(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/compare', async (req) => {
    const { a, b } = req.query as { a?: string; b?: string };
    if (!a || !b || a === b)
      throw new ApiError('VALIDATION_FAILED', "Query parameters 'a' and 'b' are required and must differ", { field: 'a,b' });
    const ra = ctx.manager.getRun(a);
    if (!ra) throw runNotFound(a);
    const rb = ctx.manager.getRun(b);
    if (!rb) throw runNotFound(b);
    for (const r of [ra, rb]) {
      if (ctx.manager.isActive(r.id) || !TERMINAL_STATUSES.includes(r.status))
        throw new ApiError('RUN_NOT_FINISHED', `Run '${r.id}' has not finished`, { id: r.id, status: r.status });
    }
    return compareRuns(ra, rb);
  });
}
