import type { ErrorCode } from "../shared/api";

/**
 * Thrown by handlers, caught by app.onError (index.ts) and turned into the
 * spec §7.3 error shape: {error, message, ...extra}.
 */
export class ApiError extends Error {
  status: number;
  code: ErrorCode;
  extra?: Record<string, unknown>;

  constructor(status: number, code: ErrorCode, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }

  toJSON(): { error: ErrorCode; message: string } & Record<string, unknown> {
    return { error: this.code, message: this.message, ...this.extra };
  }
}

export function notFound(message = "not found"): ApiError {
  return new ApiError(404, "not_found", message);
}

export function badRequest(message: string): ApiError {
  return new ApiError(400, "bad_request", message);
}

export function forbidden(message = "forbidden"): ApiError {
  return new ApiError(403, "forbidden", message);
}

export function unauthorized(message = "unauthorized"): ApiError {
  return new ApiError(401, "unauthorized", message);
}

export function needsDue(
  message = "the item needs a due date before it can go on the calendar",
): ApiError {
  return new ApiError(409, "needs_due", message);
}

export function invalidTransition(message: string): ApiError {
  return new ApiError(409, "invalid_transition", message);
}
