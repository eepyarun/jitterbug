import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { ApiError, runNotFound, validation } from '../errors.js';
import { RUN_STATUSES, TERMINAL_STATUSES, WORKLOADS } from '../types.js';
import type { RunStatus, Workload } from '../types.js';
import { toSummary } from '../collector/summary.js';
import { regate } from '../collector/gate.js';
import { assertObjectBody, stripUndef, validateGateConfig } from '../collector/validate.js';
import { clone } from '../util.js';

function intParam(q: Record<string, string | undefined>, name: string, dflt: number, min: number, max: number): number {
  const v = q[name];
  if (v === undefined || v === '') return dflt;
  const n = Number(v);
  if (!/^-?\d+$/.test(v) || n < min || n > max) {
    throw new ApiError('VALIDATION_FAILED', `Invalid query parameter '${name}': must be an integer ${max === Infinity ? `>= ${min}` : `between ${min} and ${max}`}`, { field: name });
  }
  return n;
}

export function registerRuns(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/runs', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const limit = intParam(q, 'limit', 50, 1, 200);
    const offset = intParam(q, 'offset', 0, 0, Infinity);
    const status = q.status;
    if (status !== undefined && status !== '' && !RUN_STATUSES.includes(status as RunStatus))
      throw new ApiError('VALIDATION_FAILED', `Invalid query parameter 'status': must be one of ${RUN_STATUSES.join(', ')}`, { field: 'status' });
    const workload = q.workload;
    if (workload !== undefined && workload !== '' && !WORKLOADS.includes(workload as Workload))
      throw new ApiError('VALIDATION_FAILED', `Invalid query parameter 'workload': must be one of ${WORKLOADS.join(', ')}`, { field: 'workload' });
    let runs = ctx.store.list().map((r) => ctx.manager.getRun(r.id) ?? r);
    if (status) runs = runs.filter((r) => r.status === status);
    if (workload) runs = runs.filter((r) => r.config.workload === workload);
    return { items: runs.slice(offset, offset + limit).map(toSummary), total: runs.length, limit, offset };
  });

  app.post('/api/runs', async (req, reply) => {
    const run = await ctx.manager.createRun(req.body);
    return reply.code(202).send(run);
  });

  app.get('/api/runs/:id', async (req) => {
    const { id } = req.params as { id: string };
    const run = ctx.manager.getRun(id);
    if (!run) throw runNotFound(id);
    return run;
  });

  app.delete('/api/runs/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = ctx.manager.getRun(id);
    if (!run) throw runNotFound(id);
    if (ctx.manager.isActive(id) || !TERMINAL_STATUSES.includes(run.status))
      throw new ApiError('RUN_ACTIVE', `Run '${id}' is still active; stop it before deleting`, { id });
    ctx.store.delete(id);
    return reply.code(204).send();
  });

  app.post('/api/runs/:id/stop', async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = ctx.manager.stopRun(id);
    return reply.code(202).send(run);
  });

  app.post('/api/runs/:id/gate', async (req) => {
    const { id } = req.params as { id: string };
    const run = ctx.manager.getRun(id);
    if (!run) throw runNotFound(id);
    if (ctx.manager.isActive(id) || !TERMINAL_STATUSES.includes(run.status) || !run.metrics)
      throw new ApiError('RUN_NOT_FINISHED', `Run '${id}' has not finished; gate can only be evaluated on completed runs`, { id, status: run.status });
    const body = assertObjectBody(req.body);
    const merged = { ...run.gate_config, ...stripUndef(body) };
    const g = validateGateConfig(merged, '');
    let baseline = null;
    if (g.baseline_run_id) {
      baseline = ctx.store.get(g.baseline_run_id) ?? null;
      if (!baseline || baseline.status !== 'completed' || !baseline.metrics)
        throw new ApiError('BASELINE_NOT_FOUND', `baseline_run_id '${g.baseline_run_id}' does not exist or is not completed`, { baseline_run_id: g.baseline_run_id });
    }
    return regate(clone(run), g, ctx.store.loadSamples(id), baseline);
  });
}

export { validation };
