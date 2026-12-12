#!/usr/bin/env node
// Runs a bash script from backend/: inside WSL2 on Windows (distro from WSL_DISTRO, default Ubuntu-22.04),
// directly with bash on Linux/macOS. Usage: node scripts/wsl-run.mjs target/scripts/build.sh [args...]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [script, ...args] = process.argv.slice(2);
if (!script) { console.error('usage: node scripts/wsl-run.mjs <script.sh> [args...]'); process.exit(2); }
const abs = path.resolve(backendDir, script);
if (!existsSync(abs)) { console.error(`wsl-run: ${abs} not found`); process.exit(2); }

function envFromDotenv(key) {
  for (const f of [path.join(backendDir, '..', '.env'), path.join(backendDir, '.env')]) {
    if (!existsSync(f)) continue;
    const m = readFileSync(f, 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm'));
    if (m) return m[1].trim().replace(/^"|"$/g, '');
  }
  return undefined;
}

let res;
if (process.platform === 'win32') {
  const distro = process.env.WSL_DISTRO || envFromDotenv('WSL_DISTRO') || 'Ubuntu-22.04';
  // C:\x\y -> /mnt/c/x/y ; quoted for bash -lc
  const toWsl = (p) => p.replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`).replace(/\\/g, '/');
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const cmd = `cd ${q(toWsl(backendDir))} && bash ${q(toWsl(abs))} ${args.map(q).join(' ')}`;
  console.error(`wsl-run: [${distro}] ${script}`);
  res = spawnSync('wsl.exe', ['-d', distro, '--', 'bash', '-lc', cmd], { stdio: 'inherit' });
} else {
  res = spawnSync('bash', [abs, ...args], { stdio: 'inherit', cwd: backendDir });
}
if (res.error) { console.error(`wsl-run: ${res.error.message}`); process.exit(1); }
process.exit(res.status ?? 1);
