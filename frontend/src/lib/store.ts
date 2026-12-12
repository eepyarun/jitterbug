"use client";
// Small zustand store (SPEC section 9): options/target, run controls, the active live run, AI panel, toasts.
import { create } from "zustand";
import { ApiError, getApi } from "./api";
import type { Subscription } from "./api-types";
import { applyPatch, deepMerge, defaultLabel, matchPreset } from "./config";
import { fmtSeconds, fmtTimes, fmtUs, type UnitMode } from "./format";
import { nextCelebration, verdictOf, type CelebrationMemory } from "./mascot";
import { applyEvent, initLive, type LiveState } from "./live";
import type {
  Explanation, GateConfig, Health, Options, Run, RunConfig, RunConfigPatch, StartRunRequest, Target, Workload,
} from "./types";
import { ACTIVE_STATUSES } from "./types";

export type Async<T> = { status: "idle" | "loading" | "ok" | "error"; data: T | null; error: string | null; code?: string };
const idle = <T,>(): Async<T> => ({ status: "idle", data: null, error: null });

export interface Toast {
  id: number;
  tone: "fail" | "pass" | "info" | "warn";
  title: string;
  body?: string;
}

export interface Controls {
  presetId: string; // preset id or "custom"
  config: RunConfig;
  wakeBudget: number;
  rttBudget: number;
}

interface State {
  ready: boolean;
  units: UnitMode;
  options: Async<Options>;
  target: Async<Target>;
  health: Async<Health>;
  controls: Controls | null;
  live: LiveState | null;
  startState: Async<Run>;
  stopState: Async<Run>;
  streamError: string | null;
  explanations: Record<string, Async<Explanation>>;
  suggestedFrom: Record<string, string>;
  finished: { id: string; workload: Workload }[];
  toasts: Toast[];
  /** increments on every spike event, so the mascot can react */
  spikePulse: number;
  /** increments when the FAIL -> PASS celebration should play (once per session) */
  celebrationPulse: number;

  init(): Promise<void>;
  refreshTarget(): Promise<void>;
  setUnits(u: UnitMode): void;
  setControls(patch: Partial<Controls>): void;
  setConfig(patch: RunConfigPatch): void;
  choosePreset(id: string): void;
  startRun(opts?: { label?: string; config?: RunConfig; gate?: Partial<GateConfig>; presetId?: string | null; suggestedFrom?: string }): Promise<Run | null>;
  stopRun(): Promise<void>;
  explain(runId: string, compareTo?: string | null): Promise<void>;
  applySuggestion(base: Run, s: Explanation["suggestions"][number]): Promise<Run | null>;
  pushToast(t: Omit<Toast, "id">): void;
  dismissToast(id: number): void;
  clearLive(): void;
  noteVerdict(run: Run): void;
}

let sub: Subscription | null = null;
let toastSeq = 0;
let celebration: CelebrationMemory = { previous: null, celebrated: false };
let targetTimer: ReturnType<typeof setInterval> | null = null;

const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
const errCode = (e: unknown) => (e instanceof ApiError ? e.code : "INTERNAL");

export const useStore = create<State>((set, get) => {
  function attach(runId: string, initial: Run) {
    sub?.close();
    set({ live: initLive(initial), streamError: null });
    sub = getApi().subscribe(runId, {
      onEvent: (e) => {
        const cur = get().live;
        if (!cur || cur.run.id !== runId) return;
        const next = applyEvent(cur, e);
        set({ live: next, streamError: null });
        if (e.type === "spike") {
          set((st) => ({ spikePulse: st.spikePulse + 1 }));
          const budget = e.metric === "wake" ? cur.run.gate_config.wake_budget_us : cur.run.gate_config.rtt_budget_us;
          get().pushToast({
            tone: "fail",
            title: `New worst ${e.metric === "wake" ? "wake-up" : "MsgSend round trip"}: ${fmtUs(e.latency_us, get().units)}`,
            body: `${fmtTimes(e.latency_us, budget)} the ${fmtUs(budget, "us").replace(".0", "")} budget · at t = ${fmtSeconds(e.t_ms)}`,
          });
        }
        if (e.type === "completed" || e.type === "aborted" || e.type === "failed") {
          sub = null;
          const r = e.run;
          set((s) => ({ finished: [...s.finished.filter((f) => f.id !== r.id), { id: r.id, workload: r.config.workload }] }));
          get().noteVerdict(r);
          if (e.type === "failed") get().pushToast({ tone: "warn", title: "Run failed", body: r.error?.message ?? "The probe reported an error" });
          if (get().options.data && !get().target.data?.connected) void get().refreshTarget();
        }
      },
      onConnectionError: (message, fatal) => {
        const cur = get().live;
        if (cur && !ACTIVE_STATUSES.includes(cur.run.status)) return;
        set({ streamError: message });
        if (fatal) sub = null;
      },
    });
  }

  return {
    ready: false,
    units: "auto",
    options: idle(),
    target: idle(),
    health: idle(),
    controls: null,
    live: null,
    startState: idle(),
    stopState: idle(),
    streamError: null,
    explanations: {},
    suggestedFrom: {},
    finished: [],
    toasts: [],
    spikePulse: 0,
    celebrationPulse: 0,

    /** Records a finished run's verdict; fires the one-time celebration on the first FAIL -> PASS flip. */
    noteVerdict(run) {
      const v = verdictOf(run);
      if (v === null) return;
      const r = nextCelebration(celebration, v);
      celebration = r.mem;
      if (r.celebrate) set((s) => ({ celebrationPulse: s.celebrationPulse + 1 }));
    },

    async init() {
      if (get().ready || get().options.status === "loading") return;
      const api = getApi();
      set({ options: { status: "loading", data: null, error: null } });
      void get().refreshTarget();
      api.getHealth().then(
        (h) => set({ health: { status: "ok", data: h, error: null } }),
        (e) => set({ health: { status: "error", data: null, error: errMsg(e) } }),
      );
      try {
        const o = await api.getOptions();
        const preset = o.presets.find((p) => p.id === "default-rr10") ?? null;
        const config = deepMerge(o.defaults.config, preset?.config_patch);
        set({
          options: { status: "ok", data: o, error: null },
          controls: get().controls ?? { presetId: preset?.id ?? "custom", config, wakeBudget: o.defaults.gate.wake_budget_us, rttBudget: o.defaults.gate.rtt_budget_us },
          ready: true,
        });
      } catch (e) {
        set({ options: { status: "error", data: null, error: errMsg(e), code: errCode(e) } });
        return;
      }
      // Reload resilience (SPEC E6): re-attach to an active run; its snapshot restores the live view.
      if (!get().live) {
        try {
          const list = await api.listRuns({ limit: 10 });
          const act = list.items.find((r) => ACTIVE_STATUSES.includes(r.status));
          if (act) {
            const run = await api.getRun(act.id);
            attach(run.id, run);
          }
        } catch {
          /* non-fatal */
        }
      }
      if (!targetTimer && api.kind === "http") targetTimer = setInterval(() => void get().refreshTarget(), 10000);
    },

    async refreshTarget() {
      const prev = get().target;
      set({ target: { ...prev, status: prev.data ? prev.status : "loading" } });
      try {
        const t = await getApi().getTarget();
        set({ target: { status: "ok", data: t, error: null } });
      } catch (e) {
        set({ target: { status: "error", data: null, error: errMsg(e), code: errCode(e) } });
      }
    },

    setUnits: (u) => set({ units: u }),

    setControls(patch) {
      const c = get().controls;
      if (c) set({ controls: { ...c, ...patch } });
    },

    setConfig(patch) {
      const c = get().controls;
      const o = get().options.data;
      if (!c || !o) return;
      const config = applyPatch(c.config, patch);
      const affectsPreset = Object.keys(patch).some((k) => ["policy", "priority", "runmask", "mlockall"].includes(k));
      set({ controls: { ...c, config, presetId: affectsPreset ? (matchPreset(config, o.presets)?.id ?? "custom") : c.presetId } });
    },

    choosePreset(id) {
      const c = get().controls;
      const o = get().options.data;
      if (!c || !o) return;
      const p = o.presets.find((x) => x.id === id);
      set({ controls: { ...c, presetId: id, config: p ? applyPatch(c.config, p.config_patch) : c.config } });
    },

    async startRun(opts = {}) {
      const { controls: c, options } = get();
      if (!c || !options.data) return null;
      if (get().live && ACTIVE_STATUSES.includes(get().live!.run.status)) return null;
      const config = opts.config ?? c.config;
      const presetId = opts.presetId !== undefined ? opts.presetId : c.presetId === "custom" ? null : c.presetId;
      const body: StartRunRequest = {
        label: opts.label ?? defaultLabel(options.data, presetId, config.workload),
        preset: presetId,
        config,
        gate: { wake_budget_us: c.wakeBudget, rtt_budget_us: c.rttBudget, ...opts.gate },
      };
      set({ startState: { status: "loading", data: null, error: null }, stopState: idle() });
      try {
        const run = await getApi().startRun(body);
        set((s) => ({
          startState: { status: "ok", data: run, error: null },
          suggestedFrom: opts.suggestedFrom ? { ...s.suggestedFrom, [run.id]: opts.suggestedFrom } : s.suggestedFrom,
          explanations: { ...s.explanations, [run.id]: idle() },
        }));
        attach(run.id, run);
        return run;
      } catch (e) {
        set({ startState: { status: "error", data: null, error: errMsg(e), code: errCode(e) } });
        if (errCode(e) === "TARGET_UNREACHABLE") void get().refreshTarget();
        return null;
      }
    },

    async stopRun() {
      const live = get().live;
      if (!live) return;
      set({ stopState: { status: "loading", data: null, error: null } });
      try {
        const run = await getApi().stopRun(live.run.id);
        set({ stopState: { status: "ok", data: run, error: null } });
        const cur = get().live;
        if (cur && cur.run.id === run.id && ACTIVE_STATUSES.includes(cur.run.status)) {
          set({ live: { ...cur, run: { ...cur.run, status: "stopping" } } });
        }
      } catch (e) {
        set({ stopState: { status: "error", data: null, error: errMsg(e), code: errCode(e) } });
      }
    },

    async explain(runId, compareTo = null) {
      const key = explainKey(runId, compareTo);
      set((s) => ({ explanations: { ...s.explanations, [key]: { status: "loading", data: null, error: null } } }));
      try {
        const e = await getApi().explain(runId, compareTo);
        set((s) => ({ explanations: { ...s.explanations, [key]: { status: "ok", data: e, error: null } } }));
      } catch (err) {
        set((s) => ({ explanations: { ...s.explanations, [key]: { status: "error", data: null, error: errMsg(err), code: errCode(err) } } }));
      }
    },

    async applySuggestion(base, s) {
      const o = get().options.data;
      const c = get().controls;
      if (!o || !c) return null;
      const config = applyPatch(base.config, s.config_patch);
      const preset = matchPreset(config, o.presets);
      // Show the suggested config in the controls (SPEC section 10 step 5), keep the same gate config.
      set({
        controls: {
          ...c, config, presetId: preset?.id ?? "custom",
          wakeBudget: base.gate_config.wake_budget_us, rttBudget: base.gate_config.rtt_budget_us,
        },
      });
      return get().startRun({
        label: `Suggested · ${s.title}`,
        config,
        presetId: preset?.id ?? null,
        gate: { ...base.gate_config },
        suggestedFrom: base.id,
      });
    },

    pushToast(t) {
      const id = ++toastSeq;
      set((s) => ({ toasts: [...s.toasts.slice(-1), { ...t, id }] }));
      setTimeout(() => get().dismissToast(id), 3200);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    clearLive() {
      sub?.close();
      sub = null;
      set({ live: null, startState: idle(), stopState: idle(), streamError: null });
    },
  };
});

export function isActive(run: Run | null | undefined): boolean {
  return !!run && ACTIVE_STATUSES.includes(run.status);
}

export function explainKey(runId: string, compareTo?: string | null): string {
  return compareTo ? `${runId}|${compareTo}` : runId;
}
