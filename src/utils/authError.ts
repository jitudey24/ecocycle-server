import { ApiError } from './ApiError.js';

const STATUS_CODES: Record<string, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  UNPROCESSABLE_ENTITY: 422,
  TOO_MANY_REQUESTS: 429,
};

interface BetterAuthErrorShape {
  status?: string | number;
  statusCode?: number;
  body?: { message?: string };
  message?: string;
}

/** Convert errors thrown by Better Auth API calls into ApiError responses. */
export const toApiError = (
  error: unknown,
  fallbackMessage = 'Authentication request failed.'
): ApiError => {
  if (error instanceof ApiError) {
    return error;
  }

  const err = (error ?? {}) as BetterAuthErrorShape;
  const statusCode =
    typeof err.statusCode === 'number'
      ? err.statusCode
      : typeof err.status === 'number'
        ? err.status
        : typeof err.status === 'string' && STATUS_CODES[err.status]
          ? STATUS_CODES[err.status]
          : 500;

  return new ApiError(statusCode, err.body?.message ?? err.message ?? fallbackMessage);
};
