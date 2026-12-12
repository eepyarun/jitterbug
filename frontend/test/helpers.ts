import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { MockData } from "../src/lib/mock-api";

// Tests read the frozen contract examples directly (read-only; no build-time cross-folder import).
export const MOCK: MockData = JSON.parse(readFileSync(resolve(__dirname, "../../docs/MOCK_DATA.json"), "utf8"));
export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
