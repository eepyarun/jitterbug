// Copies ../docs/MOCK_DATA.json -> public/mock/mock-data.json (SPEC section 4 / Appendix A).
// Runs as predev/prebuild. Read-only access to /docs; never imported at build time.
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../../docs/MOCK_DATA.json");
const dest = resolve(here, "../public/mock/mock-data.json");

if (!existsSync(src)) {
  const msg = `[sync-mock] ${src} not found`;
  if (String(process.env.USE_MOCK).toLowerCase() === "true") {
    console.error(`${msg}; USE_MOCK=true needs it.`);
    process.exit(1);
  }
  console.warn(`${msg}; skipping (mock mode will be unavailable).`);
  process.exit(0);
}
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(src, dest);
console.log(`[sync-mock] copied MOCK_DATA.json (${Math.round(statSync(dest).size / 1024)} KB) -> public/mock/mock-data.json`);
