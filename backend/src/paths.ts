import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Directory of backend/ (found by walking up to the package.json named "backend"); works from src/ (tsx) and dist/. */
function findBackendDir(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const pj = join(dir, 'package.json');
    if (existsSync(pj)) {
      try { if (JSON.parse(readFileSync(pj, 'utf8')).name === 'backend') return dir; } catch { /* keep walking */ }
    }
    dir = dirname(dir);
  }
  return resolve(process.cwd());
}

export const BACKEND_DIR = findBackendDir();
export const REPO_ROOT = resolve(BACKEND_DIR, '..');
export const MOCK_DATA_PATH = join(REPO_ROOT, 'docs', 'MOCK_DATA.json');
export const VERSION: string = JSON.parse(readFileSync(join(BACKEND_DIR, 'package.json'), 'utf8')).version;

let mockCache: any | undefined;
/** docs/MOCK_DATA.json, read-only (used for seeding and tests). Returns null if absent. */
export function loadMockData(): any | null {
  if (mockCache !== undefined) return mockCache;
  try { mockCache = JSON.parse(readFileSync(MOCK_DATA_PATH, 'utf8')); } catch { mockCache = null; }
  return mockCache;
}
