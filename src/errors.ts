export const EXIT_CODES = {
  OK: 0,
  UNKNOWN: 1,
  AUTH: 2,
  QUOTA: 3,
  REFUSAL: 4,
  VALIDATION: 5,
  BROWSER: 6,
  TIMEOUT: 7,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

export class GemwebError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly hint?: string;

  constructor(
    message: string,
    opts: { code?: string; exitCode?: number; hint?: string; cause?: unknown } = {},
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = new.target.name;
    this.code = opts.code ?? "GEMWEB_ERROR";
    this.exitCode = opts.exitCode ?? EXIT_CODES.UNKNOWN;
    this.hint = opts.hint;
  }
}

export class AuthError extends GemwebError {
  constructor(message: string, hint?: string, cause?: unknown) {
    super(message, {
      code: "AUTH_REQUIRED",
      exitCode: EXIT_CODES.AUTH,
      hint: hint ?? "Run `gemweb login` (or `gemweb login -p <profile>`) to sign in with Google.",
      cause,
    });
  }
}

export class QuotaError extends GemwebError {
  constructor(message: string, hint?: string, cause?: unknown) {
    super(message, {
      code: "QUOTA_EXCEEDED",
      exitCode: EXIT_CODES.QUOTA,
      hint: hint ?? "Check quotas with `gemweb limits` or switch profiles via `-p <profile>`.",
      cause,
    });
  }
}

export class RefusalError extends GemwebError {
  readonly reply?: string;

  constructor(message: string, reply?: string, hint?: string, cause?: unknown) {
    super(message, {
      code: "MODEL_REFUSAL",
      exitCode: EXIT_CODES.REFUSAL,
      hint: hint ?? "Retry once, simplify the prompt, or switch model/profile.",
      cause,
    });
    this.reply = reply;
  }
}

export class ValidationError extends GemwebError {
  constructor(message: string, hint?: string, cause?: unknown) {
    super(message, {
      code: "VALIDATION_ERROR",
      exitCode: EXIT_CODES.VALIDATION,
      hint,
      cause,
    });
  }
}

export class BrowserError extends GemwebError {
  constructor(message: string, hint?: string, cause?: unknown) {
    super(message, {
      code: "BROWSER_ERROR",
      exitCode: EXIT_CODES.BROWSER,
      hint: hint ?? "Run `gemweb doctor` to inspect Chrome detection and daemon state.",
      cause,
    });
  }
}

export class TimeoutError extends GemwebError {
  constructor(message: string, hint?: string, cause?: unknown) {
    super(message, {
      code: "TIMEOUT",
      exitCode: EXIT_CODES.TIMEOUT,
      hint: hint ?? "Increase `--timeout` or retry with `--thinking low`.",
      cause,
    });
  }
}

export function toGemwebError(err: unknown): GemwebError {
  if (err instanceof GemwebError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new GemwebError(message, { code: "UNKNOWN_ERROR", exitCode: EXIT_CODES.UNKNOWN, cause: err });
}

export function formatErrorPayload(err: unknown): {
  ok: false;
  error: string;
  code: string;
  exitCode: number;
  hint?: string;
} {
  const gErr = toGemwebError(err);
  return {
    ok: false,
    error: gErr.message,
    code: gErr.code,
    exitCode: gErr.exitCode,
    ...(gErr.hint ? { hint: gErr.hint } : {}),
  };
}
