export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly expose: boolean;

  constructor(status: number, code: string, message: string, options?: { cause?: unknown; expose?: boolean }) {
    super(message, { cause: options?.cause });
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.expose = options?.expose ?? status < 500;
  }
}

export class UpstreamError extends AppError {
  readonly upstream: string;
  readonly upstreamStatus: number | undefined;

  constructor(upstream: string, message: string, upstreamStatus?: number, cause?: unknown) {
    super(502, 'UPSTREAM_ERROR', `${upstream}: ${message}`, { cause, expose: false });
    this.name = 'UpstreamError';
    this.upstream = upstream;
    this.upstreamStatus = upstreamStatus;
  }
}

/** A service that is switched off or lacks credentials. Callers degrade gracefully. */
export class NotConfiguredError extends AppError {
  readonly service: string;
  constructor(service: string, hint: string) {
    // Actionable and contains no secrets, so it is safe to show despite the 5xx status.
    super(503, 'NOT_CONFIGURED', `${service} is not configured. ${hint}`, { expose: true });
    this.name = 'NotConfiguredError';
    this.service = service;
  }
}
