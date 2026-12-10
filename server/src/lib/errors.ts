// Error types and HTTP mapping. Uniform error body: { error: { code, message, details? } }
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';

export class ApiError extends Error {
	status: number;
	code: string;
	details?: unknown;
	// Note: TS parameter properties cannot be used; Node's type stripping does not support them
	constructor(status: number, code: string, message: string, details?: unknown) {
		super(message);
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

export const notFound = (what = 'Resource') => new ApiError(404, 'NOT_FOUND', `${what} not found`);
export const badRequest = (message: string, details?: unknown) => new ApiError(400, 'VALIDATION', message, details);
export const conflict = (code: string, message: string) => new ApiError(409, code, message);

export function errorResponse(c: Context, err: unknown) {
	if (err instanceof ApiError) {
		return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status as 400);
	}
	if (err instanceof HTTPException) {
		return c.json({ error: { code: 'HTTP', message: err.message } }, err.status);
	}
	// SQLite constraint violations (foreign key/unique/check) are client-understandable errors, not 500s
	const msg = err instanceof Error ? err.message : '';
	if (/FOREIGN KEY constraint failed|UNIQUE constraint failed|CHECK constraint failed/i.test(msg)) {
		return c.json({ error: { code: 'CONSTRAINT', message: 'Data constraint violated (the record may still be referenced by other records)' } }, 409);
	}
	// Unexpected error: log the stack, leak no details externally
	console.error('[unhandled]', err);
	return c.json({ error: { code: 'INTERNAL', message: 'Internal server error' } }, 500);
}
