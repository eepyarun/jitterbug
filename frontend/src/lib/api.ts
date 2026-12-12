// Single API facade (SPEC section 9): same functions in live and mock mode; USE_MOCK swaps the implementation.
import type { ApiClient } from "./api-types";
import { createHttpApi } from "./http-api";
import { createMockApi } from "./mock-api";

export const USE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK === "true";
export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000";

let client: ApiClient | null = null;
export function getApi(): ApiClient {
  if (!client) client = USE_MOCK ? createMockApi() : createHttpApi(API_BASE_URL);
  return client;
}

export { ApiError } from "./api-types";
export type { ApiClient } from "./api-types";
