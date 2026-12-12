export declare const EXIT_CODES: {
    readonly OK: 0;
    readonly UNKNOWN: 1;
    readonly AUTH: 2;
    readonly QUOTA: 3;
    readonly REFUSAL: 4;
    readonly VALIDATION: 5;
    readonly BROWSER: 6;
    readonly TIMEOUT: 7;
};
export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];
export declare class GemwebError extends Error {
    readonly code: string;
    readonly exitCode: number;
    readonly hint?: string;
    constructor(message: string, opts?: {
        code?: string;
        exitCode?: number;
        hint?: string;
        cause?: unknown;
    });
}
export declare class AuthError extends GemwebError {
    constructor(message: string, hint?: string, cause?: unknown);
}
export declare class QuotaError extends GemwebError {
    constructor(message: string, hint?: string, cause?: unknown);
}
export declare class RefusalError extends GemwebError {
    readonly reply?: string;
    constructor(message: string, reply?: string, hint?: string, cause?: unknown);
}
export declare class ValidationError extends GemwebError {
    constructor(message: string, hint?: string, cause?: unknown);
}
export declare class BrowserError extends GemwebError {
    constructor(message: string, hint?: string, cause?: unknown);
}
export declare class TimeoutError extends GemwebError {
    constructor(message: string, hint?: string, cause?: unknown);
}
export declare function toGemwebError(err: unknown): GemwebError;
export declare function formatErrorPayload(err: unknown): {
    ok: false;
    error: string;
    code: string;
    exitCode: number;
    hint?: string;
};
