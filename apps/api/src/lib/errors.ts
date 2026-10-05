import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from './logger.js';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const forbidden = (msg = 'You do not have access to this') => new HttpError(403, msg);
export const notFound = (what = 'Not found') => new HttpError(404, what);

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'Invalid request', details: err.flatten() });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, details: err.details });
    return;
  }
  if (err?.code === 11000) {
    res.status(409).json({ error: 'Already exists', details: err.keyValue });
    return;
  }
  if (err?.name === 'CastError') {
    res.status(400).json({ error: `Invalid ${err.path}` });
    return;
  }
  if (err?.name === 'MulterError') {
    res.status(400).json({ error: err.message });
    return;
  }
  logger.error({ err }, 'Unhandled error');
  res.status(500).json({ error: 'Something went wrong' });
};
