/* eslint-disable @n8n/community-nodes/no-restricted-imports */
import assert from 'node:assert/strict';
import test from 'node:test';

import { NodeApiError, NodeOperationError } from 'n8n-workflow';

import { GscMagic } from '../nodes/GscMagic/GscMagic.node.ts';
import { getTools, siteSearch } from '../nodes/GscMagic/methods/loadOptions.ts';
import { UNREADABLE_RESPONSE_MESSAGE, callTool } from '../nodes/GscMagic/shared/transport.ts';

const TOKEN = 'gsm_super_secret_token';

interface Request {
	method: string;
	url: string;
	body?: Record<string, unknown>;
}

interface Reply {
	statusCode: number;
	headers?: Record<string, string>;
	body: unknown;
}

type Handler = (request: Request) => Reply | Error;

function context(
	params: Record<string, unknown>,
	handler: Handler,
	extra: { continueOnFail?: boolean; items?: number; endpoint?: string } = {},
) {
	const calls: Array<Request & { name?: string; options: Record<string, unknown> }> = [];
	const ctx = {
		getInputData: () => Array.from({ length: extra.items ?? 1 }, () => ({ json: {} })),
		getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		getNode: () => ({ name: 'GSC Magic', type: 'n8n-nodes-gscmagic.gscMagic', typeVersion: 1, position: [0, 0], parameters: {}, id: 'x' }),
		getCredentials: async () => ({ accessToken: TOKEN, endpoint: extra.endpoint ?? 'https://api.gscmagic.com' }),
		continueOnFail: () => extra.continueOnFail === true,
		helpers: {
			httpRequestWithAuthentication: async (_cred: string, options: Request & Record<string, unknown>) => {
				const request = { method: options.method, url: options.url, body: options.body };
				const match = /\/v1\/tools\/([^/]+)$/.exec(options.url);
				calls.push({ ...request, name: match ? decodeURIComponent(match[1]) : undefined, options });
				const out = handler(request);
				if (out instanceof Error) throw out;
				return { headers: {}, ...out };
			},
			prepareBinaryData: async (buffer: Buffer, fileName: string, mimeType: string) => ({
				data: buffer.toString('base64'),
				fileName,
				mimeType,
			}),
		},
	};
	return { ctx, calls };
}

const ok = (data: unknown, chart?: { data: string; mime_type: string; alt?: string }): Reply => ({
	statusCode: 200,
	body: { data, ...(chart ? { chart } : {}) },
});

const fail = (statusCode: number, error: string, message: string, headers: Record<string, string> = {}): Reply => ({
	statusCode,
	headers,
	body: { error, message },
});

const run = (ctx: unknown) => new GscMagic().execute.call(ctx as never);

test('Search Analytics posts the arguments to /v1/tools/gsc_query_analytics and returns the data', async () => {
	const { ctx, calls } = context(
		{ operation: 'searchAnalytics', site: 'sc-domain:example.com', dateRange: 'last_7_days', dimensions: ['query'], limit: 10, includeChart: false, splitIntoItems: false },
		() => ok({ summary: { rows_total: 1 }, rows: [{ query: 'x', clicks: 3 }] }),
	);
	const [[item]] = await run(ctx);
	assert.equal(calls[0].method, 'POST');
	assert.equal(calls[0].url, 'https://api.gscmagic.com/v1/tools/gsc_query_analytics');
	assert.deepEqual(calls[0].body, { site: 'sc-domain:example.com', range: 'last_7_days', dimensions: ['query'], limit: 10 });
	assert.deepEqual(item.json, { summary: { rows_total: 1 }, rows: [{ query: 'x', clicks: 3 }] });
	assert.equal(item.binary, undefined);
	assert.deepEqual(item.pairedItem, { item: 0 });
});

test('a credential saved by 0.1.x with the MCP endpoint calls the REST API', async () => {
	for (const endpoint of ['https://mcp.gscmagic.com/mcp', 'https://mcp.gscmagic.com/mcp/']) {
		const { ctx, calls } = context({ operation: 'listSites' }, () => ok([{ siteUrl: 'a' }]), { endpoint });
		const [[item]] = await run(ctx);
		assert.equal(calls[0].method, 'POST');
		assert.equal(calls[0].url, 'https://api.gscmagic.com/v1/tools/gsc_list_sites');
		assert.deepEqual(calls[0].body, {});
		assert.deepEqual(item.json, { result: [{ siteUrl: 'a' }] });
	}
});

test('Split Into Items emits one item per row', async () => {
	const { ctx } = context({ operation: 'quickWins', site: 'a', splitIntoItems: true }, () =>
		ok({ rows: [{ q: 1 }, { q: 2 }, { q: 3 }] }),
	);
	const [out] = await run(ctx);
	assert.deepEqual(out.map((i) => i.json), [{ q: 1 }, { q: 2 }, { q: 3 }]);
});

test('a tool without data returns { result: null }', async () => {
	const { ctx } = context({ operation: 'listSites' }, () => ok(null));
	const [[item]] = await run(ctx);
	assert.deepEqual(item.json, { result: null });
});

test('the chart becomes binary.chart on the first item', async () => {
	const { ctx } = context({ operation: 'trafficDrops', site: 'a', includeChart: true, splitIntoItems: true }, () =>
		ok({ losers: [{ key: 'p' }], gainers: [{ key: 'q' }] }, { data: 'iVBORw0KGgo=', mime_type: 'image/png', alt: 'chart' }),
	);
	const [out] = await run(ctx);
	assert.equal(out.length, 2);
	assert.equal(out[0].binary?.chart.mimeType, 'image/png');
	assert.equal(out[0].binary?.chart.fileName, 'chart.png');
	assert.equal(out[0].binary?.chart.data, 'iVBORw0KGgo=');
	assert.equal(out[1].binary, undefined);
});

test('401 becomes the friendly message and never leaks the token', async () => {
	const { ctx } = context({ operation: 'listSites' }, () =>
		fail(401, 'unauthenticated', `This access token ${TOKEN} is invalid`, { 'www-authenticate': 'Bearer' }),
	);
	await assert.rejects(run(ctx), (e: Error) => {
		assert.ok(e instanceof NodeApiError);
		assert.equal(
			e.message,
			'GSC Magic rejected the access token (wrong, expired or revoked). Create a new token in the dashboard → Connect → Access tokens.',
		);
		assert.ok(!JSON.stringify(e).includes(TOKEN));
		return true;
	});
});

test('a 401 thrown by the HTTP helper also becomes the friendly message', async () => {
	const failure = Object.assign(new Error(`Request failed with Authorization: Bearer ${TOKEN}`), { httpCode: '401' });
	const { ctx } = context({ operation: 'listSites' }, () => failure);
	await assert.rejects(run(ctx), (e: Error) => {
		assert.match(e.message, /rejected the access token/);
		assert.ok(!JSON.stringify(e).includes(TOKEN));
		return true;
	});
});

test('a tool error becomes a NodeApiError with the API message and never the token', async () => {
	const { ctx } = context({ operation: 'listSites' }, () => fail(422, 'tool_error', 'nope'));
	await assert.rejects(run(ctx), (e: Error) => {
		assert.ok(e instanceof NodeApiError);
		assert.equal(e.message, 'nope');
		assert.equal((e as NodeApiError).httpCode, '422');
		assert.ok(!JSON.stringify(e).includes(TOKEN));
		return true;
	});
});

test('an API message that echoes the token is redacted', async () => {
	const { ctx } = context({ operation: 'listSites' }, () => fail(422, 'tool_error', `bad ${TOKEN}`));
	await assert.rejects(run(ctx), (e: Error) => {
		assert.equal(e.message, 'bad [REDACTED]');
		assert.ok(!JSON.stringify(e).includes(TOKEN));
		return true;
	});
});

test('plan limits pass the API message through and keep Retry-After in the description', async () => {
	const message = 'Daily limit reached: 10 of 10 calls used today.';
	const { ctx } = context({ operation: 'listSites' }, () =>
		fail(429, 'daily_limit_reached', message, { 'retry-after': '3600' }),
	);
	await assert.rejects(run(ctx), (e: Error) => {
		assert.equal(e.message, message);
		assert.match(String((e as NodeApiError).description), /Retry after 3600 s/);
		return true;
	});
});

test('a non-JSON error page gets a readable message', async () => {
	const { ctx } = context({ operation: 'listSites' }, () => ({ statusCode: 502, body: '<html>Bad gateway</html>' }));
	await assert.rejects(run(ctx), (e: Error) => {
		assert.ok(e instanceof NodeApiError);
		assert.match(e.message, /HTTP 502/);
		return true;
	});
});

test('an unreadable 2xx body is a clear error without a misleading HTTP code', async () => {
	const { ctx } = context({ operation: 'listSites' }, () => ({ statusCode: 200, body: '<html>Login page</html>' }));
	await assert.rejects(run(ctx), (e: Error) => {
		assert.ok(!(e instanceof NodeApiError));
		assert.ok(e instanceof NodeOperationError);
		assert.equal(e.message, UNREADABLE_RESPONSE_MESSAGE);
		assert.equal((e as { httpCode?: unknown }).httpCode, undefined);
		return true;
	});
});

test('callTool refuses an empty tool name and "." / ".." before any request', async () => {
	const { ctx, calls } = context({}, () => ok([]));
	for (const name of ['', '   ', '.', '..']) {
		await assert.rejects(callTool.call(ctx as never, name, {}), (e: Error) => {
			assert.ok(e instanceof NodeOperationError, JSON.stringify(name));
			assert.match(e.message, /Tool name required/);
			return true;
		});
	}
	assert.equal(calls.length, 0);
	// through the node, Call Any Tool with ".." stops the same way
	const node = context({ operation: 'callAnyTool', tool: '..', argumentsJson: '{}', splitIntoItems: false }, () => ok([]));
	await assert.rejects(run(node.ctx), /Tool name required/);
	assert.equal(node.calls.length, 0);
});

test('network failures are redacted', async () => {
	const failure = new Error(`socket hang up for ${TOKEN}`);
	const { ctx } = context({ operation: 'listSites' }, () => failure);
	await assert.rejects(run(ctx), (e: Error) => {
		assert.match(e.message, /\[REDACTED\]/);
		assert.ok(!e.message.includes(TOKEN));
		assert.ok(!JSON.stringify(e).includes(TOKEN));
		return true;
	});
});

test('continueOnFail keeps the run going and pairs the error with its input item', async () => {
	let n = 0;
	const { ctx } = context(
		{ operation: 'listSites' },
		() => (++n === 1 ? fail(422, 'tool_error', 'nope') : ok([{ siteUrl: 'a' }])),
		{ continueOnFail: true, items: 2 },
	);
	const [out] = await run(ctx);
	assert.deepEqual(out[0].json, { error: 'nope' });
	assert.deepEqual(out[0].pairedItem, { item: 0 });
	assert.deepEqual(out[1].json, { result: [{ siteUrl: 'a' }] });
	assert.deepEqual(out[1].pairedItem, { item: 1 });
});

test('Call Any Tool uses the selected tool and the JSON arguments', async () => {
	const { ctx, calls } = context({ operation: 'callAnyTool', tool: 'ga_list_properties', argumentsJson: '{"x":1}', splitIntoItems: false }, () => ok({ done: true }));
	await run(ctx);
	assert.equal(calls[0].name, 'ga_list_properties');
	assert.deepEqual(calls[0].body, { x: 1 });
});

test('the token is never part of the request options handed to n8n', async () => {
	const { ctx, calls } = context({ operation: 'listSites' }, () => ok([]));
	await run(ctx);
	assert.ok(!JSON.stringify(calls[0].options).includes(TOKEN));
});

test('getTools lists the tools with GET /v1/tools, also for a saved MCP endpoint', async () => {
	const { ctx, calls } = context(
		{},
		() => ({
			statusCode: 200,
			body: {
				tools: [
					{ name: 'b_tool', write: false, input_schema: { type: 'object', properties: { site: {}, limit: {} } } },
					{ name: 'a_tool', title: 'A', description: 'Does A.', write: false, input_schema: { type: 'object' } },
				],
			},
		}),
		{ endpoint: 'https://mcp.gscmagic.com/mcp' },
	);
	const options = await getTools.call(ctx as never);
	assert.equal(calls[0].method, 'GET');
	assert.equal(calls[0].url, 'https://api.gscmagic.com/v1/tools');
	assert.equal(calls[0].body, undefined);
	assert.deepEqual(options, [
		{ name: 'A (a_tool)', value: 'a_tool', description: 'Does A.' },
		{ name: 'b_tool', value: 'b_tool', description: 'Arguments: site, limit' },
	]);
});

test('AI Visibility posts to /v1/tools/report_ai_visibility, splits daily rows and attaches chart', async () => {
	const { ctx, calls } = context(
		{
			operation: 'aiVisibility',
			site: 'sc-domain:example.com',
			dateRange: 'last_28_days',
			aiOptions: { searchType: 'web', country: 'USA' },
			includeChart: true,
			splitIntoItems: true,
		},
		() =>
			ok(
				{ current: { clicks: 12 }, daily: [{ date: '2026-06-01', clicks: 5 }, { date: '2026-06-02', clicks: 7 }] },
				{ data: 'iVBORw0KGgo=', mime_type: 'image/png', alt: 'AI chart' },
			),
	);
	const [out] = await run(ctx);
	assert.equal(calls[0].method, 'POST');
	assert.equal(calls[0].url, 'https://api.gscmagic.com/v1/tools/report_ai_visibility');
	assert.deepEqual(calls[0].body, {
		site: 'sc-domain:example.com',
		range: 'last_28_days',
		search_type: 'web',
		country: 'USA',
		chart: true,
	});
	assert.equal(out.length, 2);
	assert.deepEqual(out[0].json, { date: '2026-06-01', clicks: 5 });
	assert.equal(out[0].binary?.chart.mimeType, 'image/png');
	assert.equal(out[1].binary, undefined);
});

test('siteSearch lists and filters properties', async () => {
	const { ctx } = context({}, () => ok([{ siteUrl: 'sc-domain:b.com' }, { siteUrl: 'https://a.com/' }]));
	assert.deepEqual(await siteSearch.call(ctx as never, 'a.com'), {
		results: [{ name: 'https://a.com/', value: 'https://a.com/' }],
	});
	assert.equal((await siteSearch.call(ctx as never)).results.length, 2);
});
