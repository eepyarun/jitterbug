import { randomBytes } from 'node:crypto';

/** ISO 8601 UTC, second precision, with Z. */
export function isoNow(d: Date = new Date()): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
export function round1(x: number): number { return Math.round(x * 10) / 10; }
export function round6(x: number): number { return Math.round(x * 1e6) / 1e6; }
export function newRunId(): string { return 'run_' + randomBytes(4).toString('hex'); }
export const RUN_ID_RE = /^run_[0-9a-f]{8}$/;
export function clone<T>(x: T): T { return JSON.parse(JSON.stringify(x)) as T; }
export function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
/** 32-bit FNV-1a hash, used to seed the simulator RNG from a run id. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
