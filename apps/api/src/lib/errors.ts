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
    // Schemas carry plain-language messages for the fields people type into; show the first one.
    const issue = err.issues[0];
    const friendly = issue && issue.code !== 'invalid_type' && !/^(String|Number|Array|Expected|Invalid)\b/.test(issue.message);
    res.status(400).json({ error: friendly ? issue.message : 'Please check the form and try again', details: err.flatten() });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, details: err.details });
    return;
  }
  if (err?.code === 11000) {
    const field = Object.keys(err.keyValue ?? {}).join(', ');
    const error = field.includes('phone') ? 'Someone with this mobile number is already added' : field.includes('grade') ? 'This class already exists' : 'This already exists';
    res.status(409).json({ error, details: err.keyValue });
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
