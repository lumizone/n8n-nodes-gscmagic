import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IN8nHttpFullResponse,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

import {
	AUTH_REJECTED_MESSAGE,
	ApiError,
	extractToolResult,
	extractTools,
	isUnauthorized,
	normalizeApiUrl,
	redactSecret,
	toApiError,
	type ToolInfo,
	type ToolResult,
} from './api';

type GscMagicFunctions = IExecuteFunctions | ILoadOptionsFunctions;

export const CREDENTIAL_NAME = 'gscMagicApi';

const TOOL_CALL_TIMEOUT = 120000;
const TOOL_LIST_TIMEOUT = 30000;

export function buildRequestOptions(
	method: 'GET' | 'POST',
	url: string,
	body: Record<string, unknown> | undefined,
	timeout: number,
): IHttpRequestOptions {
	return {
		method: method as IHttpRequestMethods,
		url,
		headers:
			method === 'POST'
				? { Accept: 'application/json', 'Content-Type': 'application/json' }
				: { Accept: 'application/json' },
		...(body === undefined ? {} : { body: body as IDataObject }),
		json: true,
		timeout,
		// Read the API's { error, message } envelope instead of n8n's generic HTTP error.
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		disableFollowRedirect: true,
		sendCredentialsOnCrossOriginRedirect: false,
	};
}

function header(headers: unknown, name: string): string | undefined {
	if (!headers || typeof headers !== 'object') return undefined;
	for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
		if (key.toLowerCase() === name) return Array.isArray(value) ? String(value[0]) : String(value);
	}
	return undefined;
}

function apiFailure(
	context: GscMagicFunctions,
	error: ApiError,
	token: string,
	itemIndex: number | undefined,
): NodeApiError {
	if (error.status === 401) {
		// The message is safe to show to the user.
		return new NodeApiError(context.getNode(), { message: AUTH_REJECTED_MESSAGE } as JsonObject, {
			message: AUTH_REJECTED_MESSAGE,
			httpCode: '401',
			itemIndex,
		});
	}
	const message = redactSecret(error.message, token);
	const description = error.retryAfter === undefined ? undefined : `Retry after ${error.retryAfter} s.`;
	// Carries only the API's code and message: no request options, no headers.
	return new NodeApiError(context.getNode(), { message, code: error.code } as JsonObject, {
		message,
		description,
		httpCode: String(error.status),
		itemIndex,
	});
}

async function send(
	this: GscMagicFunctions,
	method: 'GET' | 'POST',
	path: string,
	body: Record<string, unknown> | undefined,
	timeout: number,
	itemIndex?: number,
): Promise<unknown> {
	const credentials = await this.getCredentials(CREDENTIAL_NAME);
	const base = normalizeApiUrl(String(credentials.endpoint ?? ''));
	const token = String(credentials.accessToken ?? '');
	let response: IN8nHttpFullResponse;
	try {
		response = (await this.helpers.httpRequestWithAuthentication.call(
			this,
			CREDENTIAL_NAME,
			buildRequestOptions(method, `${base}${path}`, body, timeout),
		)) as IN8nHttpFullResponse;
	} catch (error) {
		if (isUnauthorized(error)) throw apiFailure(this, new ApiError('', 'unauthenticated', 401), token, itemIndex);
		const e = error as { message?: unknown; httpCode?: unknown };
		// Redacted and carries no request headers.
		const message = redactSecret(String(e?.message ?? 'Request to GSC Magic failed'), token);
		throw new NodeApiError(this.getNode(), { message } as JsonObject, {
			message,
			httpCode: e?.httpCode === undefined ? undefined : String(e.httpCode),
			itemIndex,
		});
	}
	const status = Number(response?.statusCode ?? 0);
	if (status < 200 || status >= 300) {
		throw apiFailure(this, toApiError(status, response?.body, header(response?.headers, 'retry-after')), token, itemIndex);
	}
	return response.body;
}

export const UNREADABLE_RESPONSE_MESSAGE =
	'GSC Magic answered, but the node could not read the answer. Check that the API URL in the credential points to a GSC Magic API.';

/**
 * A 2xx body that is not the documented shape. It is not an HTTP failure, so it carries no HTTP code: a NodeApiError
 * with `httpCode: '200'` would read as "the API refused the call".
 */
function readOrFail<T>(context: GscMagicFunctions, read: () => T, itemIndex?: number): T {
	try {
		return read();
	} catch (error) {
		if (error instanceof ApiError) {
			throw new NodeOperationError(context.getNode(), UNREADABLE_RESPONSE_MESSAGE, { itemIndex });
		}
		throw new NodeOperationError(context.getNode(), error as Error, { itemIndex });
	}
}

export async function callTool(
	this: GscMagicFunctions,
	name: string,
	args: Record<string, unknown>,
	itemIndex?: number,
): Promise<ToolResult> {
	// "." and ".." would be resolved as path segments and reach another endpoint than /v1/tools/{name}.
	const trimmed = name.trim();
	if (trimmed === '' || trimmed === '.' || trimmed === '..') {
		throw new NodeOperationError(this.getNode(), 'Tool name required', { itemIndex });
	}
	const body = await send.call(
		this,
		'POST',
		`/v1/tools/${encodeURIComponent(trimmed)}`,
		args,
		TOOL_CALL_TIMEOUT,
		itemIndex,
	);
	return readOrFail(this, () => extractToolResult(body), itemIndex);
}

export async function listTools(this: GscMagicFunctions): Promise<ToolInfo[]> {
	const body = await send.call(this, 'GET', '/v1/tools', undefined, TOOL_LIST_TIMEOUT);
	return readOrFail(this, () => extractTools(body));
}
