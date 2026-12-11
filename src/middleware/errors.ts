import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../lib/errors.ts';
import { log } from '../lib/log.ts';

export const notFound: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}`, requestId: res.locals.requestId } });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = res.locals.requestId as string | undefined;

  // body-parser errors
  const bp = err as { type?: string; status?: number };
  if (bp?.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.', requestId } });
    return;
  }
  if (bp?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.', requestId } });
    return;
  }

  if (err instanceof AppError) {
    if (err.status >= 500) log.error({ err, requestId, path: req.path }, 'request failed');
    res.status(err.status).json({
      error: { code: err.code, message: err.expose ? err.message : 'A required upstream service failed.', requestId },
    });
    return;
  }

  log.error({ err, requestId, path: req.path }, 'unhandled error');
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong.', requestId } });
};
