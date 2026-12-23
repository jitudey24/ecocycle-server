import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

export const errorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  const statusCode = err instanceof ApiError ? err.statusCode : 500;
  const message =
    err instanceof Error ? err.message : 'Internal Server Error';
  const errors = err instanceof ApiError ? err.errors : [];

  // Log unexpected failures server-side (Vercel function logs) so they stay
  // debuggable even when the stack is withheld from the client. Expected
  // client errors (4xx) stay out of the logs.
  if (!(err instanceof ApiError) || err.statusCode >= 500) {
    console.error(err);
  }

  // Ship stack traces only to local development clients — never on Vercel,
  // even if NODE_ENV was accidentally left at "development" there.
  const includeStack =
    env.NODE_ENV === 'development' && !process.env.VERCEL;

  res.status(statusCode).json({
    success: false,
    statusCode,
    message,
    ...(errors.length > 0 ? { errors } : {}),
    ...(includeStack && err instanceof Error ? { stack: err.stack } : {}),
  });
};
