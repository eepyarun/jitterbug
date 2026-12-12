// Simulator latency model (SPEC Appendix C). SYNTHETIC numbers, not QNX measurements.
import type { Metric, RunConfig } from '../types.js';
import { hash32 } from '../util.js';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Base { median: number; sigma: number }
interface Profile {
  name: 'A' | 'B' | 'idle' | 'io';
  wake: Base; rtt: Base;
  tail?: { p: number; meanWake: number; meanRtt: number };
  burst?: { everyMs: number; lenMin: number; lenMax: number; pWake: number; pRtt: number; addWake: (u: number) => number; addRtt: (u: number) => number };
}

const PROFILES: Record<Profile['name'], Profile> = {
  // Run A: default RR@10 under CPU stress (probe time-slices with the load)
  A: { name: 'A', wake: { median: 62, sigma: 0.55 }, rtt: { median: 34, sigma: 0.5 },
    burst: { everyMs: 120, lenMin: 8, lenMax: 70, pWake: 0.75, pRtt: 0.6, addWake: (u) => 4000 * u ** 1.6, addRtt: (u) => 3200 * u ** 1.8 } },
  // Run B: FIFO@60 (above the load)
  B: { name: 'B', wake: { median: 18, sigma: 0.33 }, rtt: { median: 12, sigma: 0.38 }, tail: { p: 0.004, meanWake: 22, meanRtt: 15 } },
  idle: { name: 'idle', wake: { median: 24, sigma: 0.42 }, rtt: { median: 15, sigma: 0.4 }, tail: { p: 0.003, meanWake: 45, meanRtt: 25 } },
  io: { name: 'io', wake: { median: 40, sigma: 0.5 }, rtt: { median: 22, sigma: 0.5 },
    burst: { everyMs: 300, lenMin: 3, lenMax: 25, pWake: 0.45, pRtt: 0.35, addWake: (u) => 900 * u, addRtt: (u) => 600 * u } },
};

/** Which behaviour a config gets (Appendix C interpolation rules). */
export function profileFor(c: RunConfig): Profile['name'] {
  if (c.workload === 'idle') return 'idle';
  if (c.policy === 'SCHED_FIFO' || c.priority > c.stress.priority) return 'B';
  return c.workload === 'io_stress' ? 'io' : 'A';
}

/** Deterministic per-run generator: sample k -> { wake_ns, rtt_ns }. Must be called with k = 0, 1, 2, ... in order. */
export class LatencyModel {
  readonly profile: Profile;
  private rngW: () => number;
  private rngR: () => number;
  private rngB: () => number;
  private burstStart = 0;
  private burstEnd = 0;
  private spare: [number | null, number | null] = [null, null];
  private tailScale = 1;
  private burstScale = 1;
  private k = 0;

  constructor(public config: RunConfig, runId: string) {
    this.profile = PROFILES[profileFor(config)];
    const seed = hash32(runId);
    this.rngW = mulberry32(seed ^ 0x9e3779b9);
    this.rngR = mulberry32(seed ^ 0x85ebca6b);
    this.rngB = mulberry32(seed ^ 0xc2b2ae35);
    // small, plausible effects of the other knobs
    if (config.runmask !== null) this.tailScale *= 0.6;
    if (!config.mlockall && this.profile.name === 'B') this.tailScale *= 1.4;
    if (this.profile.burst && config.priority < config.stress.priority) this.burstScale = 1.5; // below the load: even worse
    if (this.profile.burst) this.scheduleBurst(true);
  }

  private scheduleBurst(first: boolean): void {
    const b = this.profile.burst!;
    const gap = b.everyMs * (0.75 + 0.5 * this.rngB());
    // bursts start every ~everyMs (start to start), never overlapping the previous one
    this.burstStart = first ? gap * this.rngB() : Math.max(this.burstStart + gap, this.burstEnd + 1);
    const len = (b.lenMin + (b.lenMax - b.lenMin) * this.rngB()) * this.burstScale;
    this.burstEnd = this.burstStart + len;
  }

  private normal(i: 0 | 1, rng: () => number): number {
    const s = this.spare[i];
    if (s !== null) { this.spare[i] = null; return s; }
    let u = 0, v = 0;
    while (u === 0) u = rng();
    v = rng();
    const r = Math.sqrt(-2 * Math.log(u));
    this.spare[i] = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  }

  private one(metric: Metric, inBurst: boolean): number {
    const p = this.profile;
    const i = metric === 'wake' ? 0 : 1;
    const rng = metric === 'wake' ? this.rngW : this.rngR;
    const base = metric === 'wake' ? p.wake : p.rtt;
    let us = base.median * Math.exp(base.sigma * this.normal(i, rng));
    if (p.tail && rng() < p.tail.p * this.tailScale) us += -Math.log(1 - rng()) * (metric === 'wake' ? p.tail.meanWake : p.tail.meanRtt);
    if (p.burst && inBurst) {
      const prob = metric === 'wake' ? p.burst.pWake : p.burst.pRtt;
      if (rng() < prob) us += (metric === 'wake' ? p.burst.addWake : p.burst.addRtt)(rng());
    }
    // payload cost for the message round trip (~1 us per KB copy, both directions)
    if (metric === 'rtt') us += (this.config.payload_bytes / 1024) * 1.0;
    return Math.max(1000, Math.min(0xffffffff, Math.round(us * 1000)));
  }

  next(): { k: number; wake: number; rtt: number } {
    const k = this.k++;
    const tMs = (k * this.config.period_us) / 1000;
    let inBurst = false;
    if (this.profile.burst) {
      while (tMs >= this.burstEnd) this.scheduleBurst(false);
      inBurst = tMs >= this.burstStart;
    }
    return { k, wake: this.one('wake', inBurst), rtt: this.one('rtt', inBurst) };
  }
}
