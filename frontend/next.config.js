/** @type {import('next').NextConfig} */
const fs = require("node:fs");
const path = require("node:path");

// Root .env is shared by both workspaces (SPEC section 8). Load it without overriding real env vars.
function loadRootEnv() {
  const file = path.resolve(__dirname, "..", ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    const [, key, raw] = m;
    if (process.env[key] === undefined) process.env[key] = raw.replace(/^['"]|['"]$/g, "");
  }
}
loadRootEnv();

const useMock = String(process.env.USE_MOCK ?? process.env.NEXT_PUBLIC_USE_MOCK ?? "false").toLowerCase() === "true";
const apiBase =
  process.env.NEXT_PUBLIC_API_BASE_URL || process.env.API_BASE_URL || "http://localhost:4000";

module.exports = {
  reactStrictMode: true,
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_USE_MOCK: useMock ? "true" : "false",
    NEXT_PUBLIC_API_BASE_URL: apiBase,
  },
};
