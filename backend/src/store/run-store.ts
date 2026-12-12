// JSON-file run store: DATA_DIR/runs/<id>.json (Run) + <id>.samples.json (raw ns samples). Atomic writes (temp + rename).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Run, SamplesFile } from '../types.js';
import { TERMINAL_STATUSES } from '../types.js';
import { RUN_ID_RE, clone, isoNow } from '../util.js';
import { loadMockData } from '../paths.js';

export interface RunStoreOptions { dataDir: string; persist?: boolean; log?: (msg: string) => void }

export class RunStore {
  private runs = new Map<string, Run>();
  private samplesMem = new Map<string, SamplesFile>();
  readonly dir: string;
  readonly persist: boolean;
  private log: (msg: string) => void;

  constructor(opts: RunStoreOptions) {
    this.dir = join(opts.dataDir, 'runs');
    this.persist = opts.persist ?? true;
    this.log = opts.log ?? (() => {});
  }

  /** Scan DATA_DIR/runs. Runs left non-terminal by a crash are marked failed. */
  load(): void {
    if (!existsSync(this.dir)) { if (this.persist) mkdirSync(this.dir, { recursive: true }); return; }
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.json') || f.endsWith('.samples.json')) continue;
      try {
        const run = JSON.parse(readFileSync(join(this.dir, f), 'utf8')) as Run;
        if (!run || !RUN_ID_RE.test(run.id)) continue;
        if (!TERMINAL_STATUSES.includes(run.status)) {
          run.status = 'failed';
          run.finished_at = run.finished_at ?? isoNow();
          run.error = { code: 'COLLECTOR_RESTARTED', message: 'The collector restarted while this run was active' };
          this.runs.set(run.id, run);
          this.save(run);
        } else this.runs.set(run.id, run);
      } catch (e) { this.log(`skipping unreadable run file ${f}: ${(e as Error).message}`); }
    }
  }

  /** Import MOCK_DATA runs when the store is empty (caller decides mode/env). Returns number imported. */
  seedFromMock(): number {
    if (this.runs.size > 0) return 0;
    const mock = loadMockData();
    if (!mock?.runs) return 0;
    let n = 0;
    for (const run of Object.values(mock.runs) as Run[]) { this.save(clone(run)); n++; }
    return n;
  }

  get(id: string): Run | undefined { return this.runs.get(id); }
  has(id: string): boolean { return this.runs.has(id); }
  count(): number { return this.runs.size; }

  /** All runs, newest first (created_at desc, id as tiebreak). */
  list(): Run[] {
    return [...this.runs.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.id < b.id ? 1 : -1));
  }

  save(run: Run): void {
    this.runs.set(run.id, run);
    if (!this.persist) return;
    this.writeAtomic(join(this.dir, `${run.id}.json`), JSON.stringify(run, null, 2));
  }

  saveSamples(id: string, s: SamplesFile): void {
    if (!this.persist) { this.samplesMem.set(id, s); return; }
    this.writeAtomic(join(this.dir, `${id}.samples.json`), JSON.stringify(s));
  }

  loadSamples(id: string): SamplesFile | null {
    if (!this.persist) return this.samplesMem.get(id) ?? null;
    const p = join(this.dir, `${id}.samples.json`);
    if (!existsSync(p)) return null;
    try { return JSON.parse(readFileSync(p, 'utf8')) as SamplesFile; } catch { return null; }
  }

  delete(id: string): boolean {
    const had = this.runs.delete(id);
    this.samplesMem.delete(id);
    if (this.persist) for (const f of [`${id}.json`, `${id}.samples.json`]) rmSync(join(this.dir, f), { force: true });
    return had;
  }

  private writeAtomic(path: string, data: string): void {
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, data);
    renameSync(tmp, path);
  }
}
