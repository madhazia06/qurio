import { pino } from 'pino';
import { config } from '../config.ts';

export const log = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  // Never let secrets or private journal text reach the logs.
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.client_secret',
      '*.access_token',
      '*.apiKey',
      'password',
      '*.password',
      'text',
      '*.text',
      'input',
    ],
    censor: '[redacted]',
  },
});
