/**
 * Pure helpers for the GSC Magic REST API (`GET /v1/tools`, `POST /v1/tools/{name}`).
 * Nothing in here touches n8n, the network, the filesystem or the environment, so every
 * function can be unit-tested directly.
 */

export const DEFAULT_API_URL = 'https://api.gscmagic.com';

const HOSTED_MCP_HOST = 'mcp.gscmagic.com';
const HOSTED_API_HOST = 'api.gscmagic.com';

export interface ToolInfo {
	name: string;
	title?: string;
	description?: string;
	write: boolean;
	/** The tool's JSON Schema (`input_schema` in the API). */
	inputSchema: { properties?: Record<string, unknown>; [key: string]: unknown };
}

export interface ToolImage {
	/** Base64 image bytes. */
	data: string;
	mimeType: string;
	alt?: string;
}

export interface ToolResult {
	/** The tool's JSON result (`null` when the tool has no data). */
	data: unknown;
	/** The chart, present only when the tool produced one. */
	image?: ToolImage;
}

/** A non-2xx answer of the API, or a 2xx answer that could not be read. */
export class ApiError extends Error {
	constructor(
		message: string,
		readonly code: string,
		readonly status: number,
		readonly retryAfter?: number,
	) {
		super(message);
		this.name = 'ApiError';
	}
}

export const AUTH_REJECTED_MESSAGE =
	'GSC Magic rejected the access token (wrong, expired or revoked). Create a new token in the dashboard → Connect → Access tokens.';

function isLoopback(hostname: string): boolean {
	return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/**
 * Turns the saved API URL into the base the `/v1` paths are appended to. Accepts every form saved by 0.1.x:
 * a trailing `/mcp` (or `/v1`) and trailing slashes are dropped, and the hosted MCP host maps to the API host.
 */
export function normalizeApiUrl(value: string): string {
	const trimmed = value.trim();
	if (!URL.canParse(trimmed)) throw new Error('API URL must be a valid absolute URL');
	const url = new URL(trimmed);
	if (url.username || url.password) {
		throw new Error('API URL must not include credentials');
	}
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
		throw new Error('API URL must use HTTPS unless it points to a local development server');
	}
	const host = url.hostname === HOSTED_MCP_HOST ? url.host.replace(HOSTED_MCP_HOST, HOSTED_API_HOST) : url.host;
	const path = url.pathname
		.replace(/\/+$/, '')
		.replace(/\/(mcp|v1)$/i, '')
		.replace(/\/+$/, '');
	return `${url.protocol}//${host}${path}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The n8n helper hands over parsed JSON, but a body sent without a JSON content type stays a string. */
function readBody(body: unknown): unknown {
	if (typeof body !== 'string') return body;
	const trimmed = body.trim();
	if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return body;
	try {
		return JSON.parse(trimmed) as unknown;
	} catch {
		return body;
	}
}

function unexpected(): ApiError {
	return new ApiError('GSC Magic returned an unexpected response', 'unexpected_response', 200);
}

/** Reads `{ tools: [ { name, title, description, write, input_schema } ] }`. */
export function extractTools(body: unknown): ToolInfo[] {
	const parsed = readBody(body);
	if (parsed === undefined || parsed === null) return [];
	if (!isRecord(parsed)) throw unexpected();
	if (!Array.isArray(parsed.tools)) return [];
	const tools: ToolInfo[] = [];
	for (const entry of parsed.tools as unknown[]) {
		if (!isRecord(entry) || typeof entry.name !== 'string') continue;
		tools.push({
			name: entry.name,
			...(typeof entry.title === 'string' ? { title: entry.title } : {}),
			...(typeof entry.description === 'string' ? { description: entry.description } : {}),
			write: entry.write === true,
			inputSchema: isRecord(entry.input_schema) ? (entry.input_schema as ToolInfo['inputSchema']) : {},
		});
	}
	return tools;
}

/** Reads `{ data, chart?: { mime_type, data, alt } }`. */
export function extractToolResult(body: unknown): ToolResult {
	const parsed = readBody(body);
	if (!isRecord(parsed) || !('data' in parsed)) throw unexpected();
	const result: ToolResult = { data: parsed.data };
	const chart = parsed.chart;
	if (isRecord(chart) && typeof chart.data === 'string' && chart.data.length > 0) {
		result.image = {
			data: chart.data,
			mimeType: typeof chart.mime_type === 'string' && chart.mime_type ? chart.mime_type : 'image/png',
			...(typeof chart.alt === 'string' ? { alt: chart.alt } : {}),
		};
	}
	return result;
}

function parseRetryAfter(header: string | undefined): number | undefined {
	if (header === undefined) return undefined;
	const value = header.trim();
	if (/^\d+$/.test(value)) return Number(value);
	return undefined;
}

/** Maps a non-2xx answer (`{ error, message }` envelope, or anything else) to an ApiError. */
export function toApiError(status: number, body: unknown, retryAfterHeader?: string): ApiError {
	const parsed = readBody(body);
	const retryAfter = parseRetryAfter(retryAfterHeader);
	if (isRecord(parsed) && typeof parsed.error === 'string') {
		const message =
			typeof parsed.message === 'string' && parsed.message
				? parsed.message
				: `GSC Magic answered with HTTP ${status} (${parsed.error})`;
		return new ApiError(message, parsed.error, status, retryAfter);
	}
	return new ApiError(`GSC Magic answered with HTTP ${status}`, `http_${status}`, status, retryAfter);
}

/** Replaces every occurrence of the secret in a message. */
export function redactSecret(message: string, secret: string): string {
	return secret ? message.split(secret).join('[REDACTED]') : message;
}

/** True when an error thrown by the n8n HTTP helper represents HTTP 401. */
export function isUnauthorized(error: unknown): boolean {
	if (!isRecord(error)) return false;
	const candidates = [
		error.httpCode,
		error.statusCode,
		error.status,
		isRecord(error.response) ? error.response.status : undefined,
		isRecord(error.response) ? error.response.statusCode : undefined,
		isRecord(error.cause) ? error.cause.status : undefined,
		isRecord(error.cause) ? error.cause.httpCode : undefined,
	];
	return candidates.some((c) => String(c) === '401');
}
