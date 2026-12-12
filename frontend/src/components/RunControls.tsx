"use client";
import { isActive, useStore } from "@/lib/store";
import type { Policy, Workload } from "@/lib/types";
import { cx, ErrorBox, Panel, Skeleton, Spinner } from "./ui";

export function RunControls() {
  const options = useStore((s) => s.options);
  const controls = useStore((s) => s.controls);
  const target = useStore((s) => s.target);
  const live = useStore((s) => s.live);
  const startState = useStore((s) => s.startState);
  const stopState = useStore((s) => s.stopState);
  const { setConfig, setControls, choosePreset, startRun, stopRun, init } = useStore.getState();

  if (options.status === "error") {
    return (
      <Panel title="Run setup" testId="run-controls">
        <ErrorBox message={options.error ?? "Could not load options"} code={options.code} onRetry={() => void init()} testId="options-error" />
      </Panel>
    );
  }
  if (!options.data || !controls) {
    return (
      <Panel title="Run setup" testId="run-controls">
        <div className="space-y-5" data-testid="run-controls-loading">
          {Array.from({ length: 5 }, (_, i) => (<div key={i}><Skeleton className="mb-2 h-3 w-24" /><Skeleton className="h-11 w-full" /></div>))}
          <Skeleton className="h-12 w-full" />
        </div>
      </Panel>
    );
  }
  const o = options.data;
  const c = controls.config;
  const running = isActive(live?.run);
  const starting = startState.status === "loading";
  const targetDown = target.data ? !target.data.connected : target.status === "error";
  const lock = running || starting;
  const custom = controls.presetId === "custom";
  const preset = o.presets.find((p) => p.id === controls.presetId);
  const workload = o.workloads.find((w) => w.id === c.workload);
  const disabledReason = running ? "A run is in progress. Stop it or wait for it to finish." : starting ? "Starting…" : null;
  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));
  const val = (n: number) => (Number.isNaN(n) ? "" : n);

  return (
    <Panel title="Run setup" testId="run-controls" bodyClass="space-y-5" className="lg:pr-6">
      <div>
        <label className="field-label" htmlFor="workload">Workload</label>
        <select id="workload" data-testid="workload-select" className="input" value={c.workload} disabled={lock} onChange={(e) => setConfig({ workload: e.target.value as Workload })}>
          {o.workloads.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
        </select>
        {workload && <p className="mt-1.5 text-[0.82rem] leading-snug text-fg-dim">{workload.description}</p>}
      </div>

      <div>
        <label className="field-label" htmlFor="preset">Scheduling preset</label>
        <select id="preset" data-testid="preset-select" className="input" value={controls.presetId} disabled={lock} onChange={(e) => choosePreset(e.target.value)}>
          {o.presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          <option value="custom">Custom</option>
        </select>
        <p className="mt-1.5 text-[0.82rem] leading-snug text-fg-dim">{preset?.description ?? "Set policy, priority, period, duration, CPU mask and memory locking yourself."}</p>
        {!custom && (
          <div className="num mt-2 flex flex-wrap gap-x-1.5 gap-y-1 border-l border-ink-600 pl-2.5 text-[0.8rem]" data-testid="effective-config">
            <span className="text-fg">{c.policy} · prio {c.priority}</span>
            <span className="text-fg-muted">· mlockall {c.mlockall ? "on" : "off"}</span>
            <span className="text-fg-muted">· {c.runmask === null ? "any CPU" : `runmask ${c.runmask}`}</span>
            <span className="text-fg-muted">· {c.period_us} µs · {c.duration_s} s</span>
          </div>
        )}
      </div>

      {custom && (
        <div className="grid grid-cols-2 gap-3 border-l border-ink-600 py-1 pl-3.5" data-testid="custom-config">
          <div className="col-span-2">
            <label className="field-label" htmlFor="policy">Policy</label>
            <select id="policy" data-testid="policy-select" className="input" value={c.policy} disabled={lock} onChange={(e) => setConfig({ policy: e.target.value as Policy })}>
              {o.policies.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="priority">Priority</label>
            <input id="priority" data-testid="priority-input" className="input num" type="number" min={o.priority.min} max={o.priority.max} value={val(c.priority)} disabled={lock} onChange={(e) => setConfig({ priority: num(e.target.value) })} />
          </div>
          <div>
            <label className="field-label" htmlFor="period">Period µs</label>
            <input id="period" data-testid="period-input" className="input num" type="number" min={o.limits.period_us.min} max={o.limits.period_us.max} step={100} value={val(c.period_us)} disabled={lock} onChange={(e) => setConfig({ period_us: num(e.target.value) })} />
          </div>
          <div>
            <label className="field-label" htmlFor="duration">Duration s</label>
            <input id="duration" data-testid="duration-input" className="input num" type="number" min={o.limits.duration_s.min} max={o.limits.duration_s.max} value={val(c.duration_s)} disabled={lock} onChange={(e) => setConfig({ duration_s: num(e.target.value) })} />
          </div>
          <div>
            <label className="field-label" htmlFor="runmask">Runmask</label>
            <input id="runmask" data-testid="runmask-input" className="input num" type="number" min={1} placeholder="any CPU" value={c.runmask ?? ""} disabled={lock} onChange={(e) => setConfig({ runmask: e.target.value.trim() === "" ? null : num(e.target.value) })} />
          </div>
          <div className="col-span-2 flex items-center justify-between">
            <span className="field-label !mb-0">mlockall</span>
            <button
              type="button" role="switch" aria-checked={c.mlockall} data-testid="mlockall-toggle" disabled={lock}
              onClick={() => setConfig({ mlockall: !c.mlockall })}
              className={cx("relative h-6 w-11 rounded-[2px] border transition disabled:opacity-40", c.mlockall ? "border-fg bg-fg" : "border-ink-500 bg-ink-850")}
            >
              <span className={cx("absolute top-0.5 h-[18px] w-[18px] rounded-[1px] transition-all", c.mlockall ? "left-[22px] bg-ink-950" : "left-0.5 bg-fg-muted")} />
            </button>
          </div>
          <div className="col-span-2 text-[0.75rem] text-fg-dim">Load threads run at {c.stress.policy} prio {c.stress.priority}. Above that priority, the probe preempts the load.</div>
        </div>
      )}

      <div>
        <div className="field-label">Latency budget (deadline)</div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-[0.8rem] text-fg-muted">Wake-up µs</span>
            <input data-testid="budget-wake-input" className="input num" type="number" min={1} value={val(controls.wakeBudget)} disabled={lock} onChange={(e) => setControls({ wakeBudget: num(e.target.value) })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-[0.8rem] text-fg-muted">MsgSend RTT µs</span>
            <input data-testid="budget-rtt-input" className="input num" type="number" min={1} value={val(controls.rttBudget)} disabled={lock} onChange={(e) => setControls({ rttBudget: num(e.target.value) })} />
          </label>
        </div>
        <p className="num mt-1.5 text-[0.78rem] text-fg-dim">Gate: ≤ {(o.defaults.gate.max_miss_ratio * 100).toFixed(1)}% misses, p99.9 ≤ budget, max ≤ {o.defaults.gate.hard_limit_multiplier}× budget.</p>
      </div>

      <div className="space-y-2.5 pt-1">
        <div title={disabledReason ?? undefined}>
          <button data-testid="start-run-button" className="btn-primary w-full !py-3 text-[1.02rem] font-semibold" disabled={lock} onClick={() => void startRun()}>
            {starting ? <><Spinner className="h-5 w-5" /> Starting…</> : running ? <><Spinner className="h-5 w-5" /> Run in progress</> : <>Start run</>}
          </button>
        </div>
        <div title={!running ? "Enabled only while a run is active" : undefined}>
          <button data-testid="stop-run-button" className="btn-danger w-full" disabled={!running || stopState.status === "loading" || live?.run.status === "stopping"} onClick={() => void stopRun()}>
            {stopState.status === "loading" || live?.run.status === "stopping" ? <><Spinner /> Stopping…</> : <>Stop run</>}
          </button>
        </div>
        {disabledReason && running && <p className="text-[0.8rem] text-fg-dim" data-testid="start-disabled-reason">{disabledReason}</p>}
        {targetDown && !running && (
          <div data-testid="target-down-warning" className="border-l-2 border-warn bg-warn-soft/40 px-3 py-2 text-[0.82rem] text-warn">
            Target unreachable: {target.data?.error?.message ?? target.error ?? "no handshake"}. Start will fail until the probe is up (`npm run target:up`) or the backend runs simulated.
          </div>
        )}
        {startState.status === "error" && <ErrorBox testId="start-error" message={startState.error!} code={startState.code} />}
        {stopState.status === "error" && <ErrorBox testId="stop-error" message={stopState.error!} code={stopState.code} compact />}
      </div>
    </Panel>
  );
}
