import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { ApiError, runNotFound, validation } from '../errors.js';
import { explain } from '../ai/explain.js';
import { assertObjectBody } from '../collector/validate.js';
import { TERMINAL_STATUSES } from '../types.js';
import type { Run } from '../types.js';

export function registerExplain(app: FastifyInstance, ctx: AppContext): void {
  const finished = (r: Run) => {
    if (ctx.manager.isActive(r.id) || !TERMINAL_STATUSES.includes(r.status) || !r.metrics)
      throw new ApiError('RUN_NOT_FINISHED', `Run '${r.id}' has not finished`, { id: r.id, status: r.status });
  };
  app.post('/api/explain', async (req) => {
    const body = assertObjectBody(req.body);
    const runId = body.run_id;
    if (typeof runId !== 'string' || runId === '') throw validation('run_id', 'run_id is required');
    const cmp = body.compare_to;
    if (cmp !== undefined && cmp !== null && (typeof cmp !== 'string' || cmp === ''))
      throw validation('compare_to', 'compare_to must be a run id string', cmp);
    if (cmp === runId) throw validation('compare_to', 'compare_to must differ from run_id', cmp);
    const run = ctx.manager.getRun(runId);
    if (!run) throw runNotFound(runId);
    let other: Run | null = null;
    if (typeof cmp === 'string') {
      other = ctx.manager.getRun(cmp) ?? null;
      if (!other) throw runNotFound(cmp);
    }
    finished(run);
    if (other) finished(other);
    return explain(ctx.cfg, run, other, (m) => app.log.warn(m));
  });
}
