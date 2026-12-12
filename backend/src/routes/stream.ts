// GET /api/runs/:id/stream  (API_CONTRACT section 4). SSE: `id`, `event`, `data` lines; `: ping` every 15 s.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { runNotFound } from '../errors.js';
import type { RunEvent } from '../collector/run-manager.js';
import { TERMINAL_STATUSES } from '../types.js';
import { clone } from '../util.js';

const TERMINAL_EVENTS = new Set(['completed', 'aborted', 'failed']);

export function formatSse(e: RunEvent): string {
  return `id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
}

export function registerStream(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/runs/:id/stream', async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = ctx.manager.getRun(id);
    if (!run) throw runNotFound(id);

    const lastHeader = (req.headers['last-event-id'] as string | undefined) ?? (req.query as Record<string, string>).lastEventId;
    const lastEventId = lastHeader !== undefined && /^\d+$/.test(String(lastHeader)) ? Number(lastHeader) : null;

    reply.hijack();
    const raw = reply.raw;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(reply.getHeaders())) if (v !== undefined) headers[k] = String(v);
    raw.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    raw.write(': connected\n\n');

    let closed = false;
    let unsubscribe: (() => void) | null = null;
    const ping = setInterval(() => { if (!closed) raw.write(': ping\n\n'); }, 15000);
    const end = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      unsubscribe?.();
      raw.end();
    };
    req.raw.on('close', end);

    const write = (e: RunEvent) => {
      if (closed) return;
      raw.write(formatSse(e));
      if (TERMINAL_EVENTS.has(e.type)) setImmediate(end);
    };

    const sub = ctx.manager.subscribe(id, write, lastEventId);
    if (sub) {
      unsubscribe = sub.unsubscribe;
      for (const e of sub.initial) write(e);
      return;
    }
    // finished (or never active in this process): snapshot + terminal event, then close
    const r = clone(ctx.manager.getRun(id) ?? run);
    write({ type: 'snapshot', run_id: id, seq: 1, run: r });
    const term = TERMINAL_STATUSES.includes(r.status) ? r.status : 'failed';
    write({ type: term, run_id: id, seq: 2, run: r });
  });
}
