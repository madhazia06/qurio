import { z } from 'zod';
import { AppError } from '../lib/errors.ts';

/** Parse untrusted input with a Zod schema; throws a 400 AppError with readable issues. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const issues = r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
  throw new AppError(400, 'INVALID_INPUT', issues.join('; '));
}

/**
 * Journal text is private. Endpoints that forward it to an external service
 * (LLM, Qaf) require the caller to assert explicit consent in the request.
 */
export const consent = z.literal(true, {
  error: 'Explicit consent is required: set "consent": true to send this text to the analysis services.',
});

export const verseKeySchema = z.string().regex(/^(?:[1-9]|[1-9]\d|10\d|11[0-4]):[1-9]\d{0,2}$/, 'must look like "2:255"');
