/* eslint-disable @n8n/community-nodes/no-restricted-imports */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
	AUTH_REJECTED_MESSAGE,
	ApiError,
	DEFAULT_API_URL,
	extractToolResult,
	extractTools,
	isUnauthorized,
	normalizeApiUrl,
	redactSecret,
	toApiError,
} from '../nodes/GscMagic/shared/api.ts';
import { buildRequestOptions } from '../nodes/GscMagic/shared/transport.ts';

test('normalizeApiUrl maps every saved 0.1.x form to the API', () => {
	for (const v of [
		'https://mcp.gscmagic.com/mcp',
		' https://mcp.gscmagic.com/mcp/ ',
		'https://MCP.gscmagic.com/mcp',
		'https://api.gscmagic.com',
		'https://api.gscmagic.com/v1/',
	])
		assert.equal(normalizeApiUrl(v), 'https://api.gscmagic.com');
	assert.equal(normalizeApiUrl('https://x.example/mcp'), 'https://x.example');
	assert.equal(normalizeApiUrl('http://127.0.0.1:8787/mcp'), 'http://127.0.0.1:8787');
	assert.throws(() => normalizeApiUrl('http://example.com'), /must use HTTPS/);
	assert.throws(() => normalizeApiUrl('https://u:p@example.com'), /must not include credentials/);
});

test('normalizeApiUrl keeps a self-hosted path prefix and the port, and rejects junk', () => {
	assert.equal(DEFAULT_API_URL, 'https://api.gscmagic.com');
	assert.equal(normalizeApiUrl('https://x.example/gsc/mcp'), 'https://x.example/gsc');
	assert.equal(normalizeApiUrl('https://x.example:8443/V1'), 'https://x.example:8443');
	assert.equal(normalizeApiUrl('http://localhost:8787/'), 'http://localhost:8787');
	assert.equal(normalizeApiUrl('http://[::1]:8787/mcp'), 'http://[::1]:8787');
	assert.equal(normalizeApiUrl('https://x.example/mcp?x=1#y'), 'https://x.example');
	assert.throws(() => normalizeApiUrl('nope'), /valid absolute URL/);
	assert.throws(() => normalizeApiUrl('ftp://x.example'), /must use HTTPS/);
});

test('extractToolResult returns data and the chart as an image', () => {
	assert.deepEqual(
		extractToolResult({ data: { rows: [] }, chart: { mime_type: 'image/png', data: 'AAAA', alt: 'x' } }),
		{ data: { rows: [] }, image: { data: 'AAAA', mimeType: 'image/png', alt: 'x' } },
	);
	assert.deepEqual(extractToolResult({ data: null }), { data: null });
});

test('extractToolResult tolerates a JSON string body and rejects anything else', () => {
	assert.deepEqual(extractToolResult('{"data":[{"siteUrl":"a"}]}'), { data: [{ siteUrl: 'a' }] });
	assert.deepEqual(extractToolResult({ data: 1, chart: { data: '' } }), { data: 1 });
	assert.throws(() => extractToolResult('<html>'), (e: unknown) => e instanceof ApiError && /unexpected/.test(e.message));
	assert.throws(() => extractToolResult({ nope: 1 }), ApiError);
});

test('extractTools maps input_schema', () => {
	assert.deepEqual(
		extractTools({ tools: [{ name: 'a', write: false, input_schema: { type: 'object', properties: { site: {} } } }] })[0]
			.inputSchema.properties,
		{ site: {} },
	);
});

test('extractTools keeps title, description and write, and ignores junk', () => {
	assert.deepEqual(
		extractTools({
			tools: [
				{ name: 'a', title: 'A', description: 'd', write: true, input_schema: { type: 'object' } },
				null,
				{ nope: 1 },
				{ name: 'b' },
			],
		}),
		[
			{ name: 'a', title: 'A', description: 'd', write: true, inputSchema: { type: 'object' } },
			{ name: 'b', write: false, inputSchema: {} },
		],
	);
	assert.deepEqual(extractTools(undefined), []);
	assert.throws(() => extractTools('<html>'), ApiError);
});

test('toApiError keeps the API message, code, status and Retry-After', () => {
	const e = toApiError(429, { error: 'daily_limit_reached', message: 'Daily limit of 10' }, '3600');
	assert.deepEqual([e.message, e.code, e.status, e.retryAfter], ['Daily limit of 10', 'daily_limit_reached', 429, 3600]);
	assert.equal(toApiError(502, '<html>', undefined).code, 'http_502');
});

test('toApiError reads a JSON string envelope and ignores an unreadable Retry-After', () => {
	const e = toApiError(422, '{"error":"tool_error","message":"nope"}', 'soon');
	assert.deepEqual([e.message, e.code, e.status, e.retryAfter], ['nope', 'tool_error', 422, undefined]);
	assert.match(toApiError(502, '<html>').message, /HTTP 502/);
});

test('buildRequestOptions reads the full response, refuses redirects and never carries the token', () => {
	const post = buildRequestOptions('POST', 'https://api.gscmagic.com/v1/tools/a', { x: 1 }, 5000);
	assert.equal(post.method, 'POST');
	assert.deepEqual(post.body, { x: 1 });
	assert.deepEqual(post.headers, { Accept: 'application/json', 'Content-Type': 'application/json' });
	assert.equal(post.returnFullResponse, true);
	assert.equal(post.ignoreHttpStatusErrors, true);
	assert.equal(post.json, true);
	assert.equal(post.disableFollowRedirect, true);
	assert.equal(post.sendCredentialsOnCrossOriginRedirect, false);
	assert.equal(post.timeout, 5000);
	assert.ok(!JSON.stringify(post).toLowerCase().includes('bearer'));
	const get = buildRequestOptions('GET', 'https://api.gscmagic.com/v1/tools', undefined, 30000);
	assert.equal(get.method, 'GET');
	assert.equal(get.body, undefined);
	assert.deepEqual(get.headers, { Accept: 'application/json' });
});

test('isUnauthorized recognises the shapes the n8n HTTP helper throws', () => {
	assert.equal(isUnauthorized({ httpCode: '401' }), true);
	assert.equal(isUnauthorized({ statusCode: 401 }), true);
	assert.equal(isUnauthorized({ response: { status: 401 } }), true);
	assert.equal(isUnauthorized({ cause: { status: 401 } }), true);
	assert.equal(isUnauthorized({ httpCode: '500' }), false);
	assert.equal(isUnauthorized(new Error('x')), false);
	assert.equal(isUnauthorized(null), false);
});

test('redactSecret removes the token and the auth message is the documented one', () => {
	assert.equal(redactSecret('failed for gsm_abc at gsm_abc', 'gsm_abc'), 'failed for [REDACTED] at [REDACTED]');
	assert.equal(redactSecret('nothing', ''), 'nothing');
	assert.equal(
		AUTH_REJECTED_MESSAGE,
		'GSC Magic rejected the access token (wrong, expired or revoked). Create a new token in the dashboard → Connect → Access tokens.',
	);
});
