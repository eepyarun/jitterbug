export type ErrorCode =
  | 'VALIDATION_FAILED' | 'RUN_NOT_FOUND' | 'BASELINE_NOT_FOUND' | 'RUN_ALREADY_ACTIVE' | 'RUN_ACTIVE'
  | 'RUN_NOT_ACTIVE' | 'RUN_NOT_FINISHED' | 'TARGET_UNREACHABLE' | 'INTERNAL' | 'NOT_FOUND';

export const STATUS_FOR: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 422, RUN_NOT_FOUND: 404, BASELINE_NOT_FOUND: 404, RUN_ALREADY_ACTIVE: 409,
  RUN_ACTIVE: 409, RUN_NOT_ACTIVE: 409, RUN_NOT_FINISHED: 409, TARGET_UNREACHABLE: 503, INTERNAL: 500, NOT_FOUND: 404,
};

export class ApiError extends Error {
  constructor(public code: ErrorCode, message: string, public details: Record<string, unknown> | null = null) {
    super(message);
  }
  get status(): number { return STATUS_FOR[this.code]; }
  toBody() { return { error: { code: this.code, message: this.message, details: this.details } }; }
}

export const runNotFound = (id: string) => new ApiError('RUN_NOT_FOUND', `Run '${id}' not found`, { id });
export const validation = (field: string, message: string, value?: unknown) =>
  new ApiError('VALIDATION_FAILED', message, value === undefined ? { field } : { field, value });
