import { config as loadDotenv } from 'dotenv';
import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { BACKEND_DIR, REPO_ROOT } from './paths.js';
import type { TargetKind } from './types.js';

// Root .env first (shared by both workspaces), then backend/.env if someone made one. Real env vars win.
for (const p of [join(REPO_ROOT, '.env'), join(BACKEND_DIR, '.env')]) if (existsSync(p)) loadDotenv({ path: p });

export interface AppConfig {
  port: number;
  host: string;
  corsOrigin: string;
  mode: 'live' | 'simulated';
  targetHost: string | null;       // configured TARGET_HOST (null when simulated)
  targetPort: number;
  targetKind: TargetKind;          // kind reported for a real target (TARGET_KIND, default qnx-qemu)
  dataDir: string;
  seedDemoRuns: boolean;
  aiProvider: 'mock' | 'openai-compatible';
  aiBaseUrl: string | null;
  aiApiKey: string | null;
  aiModel: string | null;
  logLevel: string;
}

const bool = (v: string | undefined, dflt: boolean) => (v === undefined || v === '' ? dflt : /^(1|true|yes|on)$/i.test(v.trim()));
const str = (v: string | undefined) => (v === undefined || v.trim() === '' ? null : v.trim());

/** DATA_DIR is resolved relative to the repo root (the default "./backend/data" is written from the root's point of view). */
export function resolveDataDir(v: string | undefined): string {
  const raw = str(v) ?? './backend/data';
  const expanded = raw.startsWith('~') ? join(homedir(), raw.slice(1)) : raw;
  return isAbsolute(expanded) ? expanded : resolve(REPO_ROOT, expanded);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const targetHost = str(env.TARGET_HOST);
  const mockTarget = bool(env.MOCK_TARGET, false);
  const mode = targetHost && !mockTarget ? 'live' : 'simulated';
  const kind = str(env.TARGET_KIND);
  return {
    port: Number(env.PORT ?? 4000) || 4000,
    host: str(env.HOST) ?? '0.0.0.0',
    corsOrigin: str(env.CORS_ORIGIN) ?? 'http://localhost:3000',
    mode,
    targetHost: mode === 'live' ? targetHost : null,
    targetPort: Number(env.TARGET_PORT ?? 7700) || 7700,
    targetKind: kind === 'qnx-hw' ? 'qnx-hw' : 'qnx-qemu',
    dataDir: resolveDataDir(env.DATA_DIR),
    seedDemoRuns: bool(env.SEED_DEMO_RUNS, true),
    aiProvider: str(env.AI_PROVIDER) === 'openai-compatible' ? 'openai-compatible' : 'mock',
    aiBaseUrl: str(env.AI_BASE_URL),
    aiApiKey: str(env.AI_API_KEY),
    aiModel: str(env.AI_MODEL),
    logLevel: str(env.LOG_LEVEL) ?? 'info',
  };
}
