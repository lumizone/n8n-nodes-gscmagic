/* eslint-disable @n8n/community-nodes/no-restricted-imports */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { GscMagicApi } from '../credentials/GscMagicApi.credentials.ts';
import { GscMagic } from '../nodes/GscMagic/GscMagic.node.ts';
import { normalizeApiUrl } from '../nodes/GscMagic/shared/api.ts';

const node = new GscMagic();
const credential = new GscMagicApi();
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('credential stores the token as a secret and sends it as a Bearer header', () => {
	const token = credential.properties.find((p) => p.name === 'accessToken');
	assert.equal(token?.typeOptions?.password, true);
	assert.deepEqual(credential.authenticate.properties.headers, {
		Authorization: '=Bearer {{$credentials.accessToken}}',
	});
	const endpoint = credential.properties.find((p) => p.name === 'endpoint');
	assert.equal(endpoint?.default, 'https://api.gscmagic.com');
	assert.equal(endpoint?.displayName, 'API URL');
});

test('credential has a declarative test that lists the tools from the configured API URL', () => {
	const request = credential.test.request;
	assert.equal(
		request.baseURL,
		'={{$credentials.endpoint.trim().replace(/^http:\\/\\/(?!(localhost|127\\.0\\.0\\.1|\\[::1\\])(:|\\/|$))/i, "https://").replace(/\\/+$/, "").replace(/\\/(mcp|v1)$/i, "").replace(/\\/\\/mcp\\.gscmagic\\.com/i, "//api.gscmagic.com")}}',
	);
	assert.equal(request.url, '/v1/tools');
	assert.equal(request.method, 'GET');
	assert.equal(request.body, undefined);
	assert.equal(request.disableFollowRedirect, true);
	const entry = node.description.credentials?.find((c) => c.name === 'gscMagicApi');
	assert.equal(entry?.testedBy, undefined);
});

test('the credential test expression normalises saved URLs like the node does', () => {
	// Applies the expression's own .trim() and .replace(/re/flags, "text") chain (no eval: the n8n lint forbids it).
	const expression = String(credential.test.request.baseURL);
	const prefix = '={{$credentials.endpoint.trim()';
	assert.ok(expression.startsWith(prefix) && expression.endsWith('}}'));
	const chain = expression.slice(prefix.length, -2);
	const step = /\.replace\(\/((?:\\.|[^/\\])+)\/([a-z]*), "([^"]*)"\)/gy;
	const replacements: Array<[RegExp, string]> = [];
	let consumed = 0;
	for (let m = step.exec(chain); m; m = step.exec(chain)) {
		replacements.push([new RegExp(m[1], m[2]), m[3]]);
		consumed = step.lastIndex;
	}
	assert.equal(consumed, chain.length, 'the expression is only trim() and replace() calls');
	assert.equal(replacements.length, 4);
	const evaluate = ({ endpoint }: { endpoint: string }) =>
		replacements.reduce((value, [re, text]) => value.replace(re, text), endpoint.trim());
	for (const endpoint of [
		'https://mcp.gscmagic.com/mcp',
		' https://mcp.gscmagic.com/mcp/ ',
		'https://MCP.gscmagic.com/mcp',
		'https://api.gscmagic.com',
		'https://api.gscmagic.com/v1/',
		'https://x.example/mcp',
		'http://127.0.0.1:8787/mcp',
	]) {
		assert.equal(evaluate({ endpoint }), normalizeApiUrl(endpoint), endpoint);
	}
	// Documented exceptions (see the comment next to the expression and CONTRIBUTING.md): the expression has no URL
	// parser, so it keeps a query or hash, and rewrites a lookalike host that merely contains mcp.gscmagic.com.
	const exceptions: Array<[string, string, string]> = [
		['https://x.example/mcp?x=1#y', 'https://x.example/mcp?x=1#y', 'https://x.example'],
		['https://mcp.gscmagic.com.example.net/mcp', 'https://api.gscmagic.com.example.net', 'https://mcp.gscmagic.com.example.net'],
	];
	// A plain-HTTP remote address: the node refuses it, the test request upgrades it to HTTPS so the token never
	// travels in cleartext. Loopback HTTP stays as typed.
	assert.equal(evaluate({ endpoint: 'http://api.gscmagic.com' }), 'https://api.gscmagic.com');
	assert.equal(evaluate({ endpoint: 'HTTP://evil.example/mcp' }), 'https://evil.example');
	assert.equal(evaluate({ endpoint: 'http://localhost:8787' }), 'http://localhost:8787');
	assert.equal(evaluate({ endpoint: 'http://[::1]:8787/' }), 'http://[::1]:8787');
	assert.equal(evaluate({ endpoint: 'http://localhost.evil.example' }), 'https://localhost.evil.example');
	assert.throws(() => normalizeApiUrl('http://api.gscmagic.com'));
	for (const [endpoint, expression, node] of exceptions) {
		assert.equal(evaluate({ endpoint }), expression, endpoint);
		assert.equal(normalizeApiUrl(endpoint), node, endpoint);
	}
});

test('node is a usable AI tool and exposes exactly the reviewed operations', () => {
	assert.equal(node.description.usableAsTool, true);
	const operation = node.description.properties.find((p) => p.name === 'operation');
	assert.deepEqual(
		(operation?.options ?? []).map((o) => ('value' in o ? o.value : null)),
		[
			'listSites',
			'searchAnalytics',
			'trafficDrops',
			'quickWins',
			'contentDecay',
			'indexHealth',
			'aiVisibility',
			'aiPages',
			'aiGrowth',
			'aiOpportunities',
			'aiVsOverall',
			'inspectUrl',
			'callAnyTool',
		],
	);
});

test('node offers site search, tool list and Include Chart only where the tools support it', () => {
	assert.ok(node.methods.listSearch.siteSearch);
	assert.ok(node.methods.loadOptions.getTools);
	const chart = node.description.properties.find((p) => p.name === 'includeChart');
	assert.deepEqual(chart?.displayOptions?.show?.operation, [
		'searchAnalytics',
		'trafficDrops',
		'quickWins',
		'aiVisibility',
		'aiPages',
		'aiGrowth',
		'aiOpportunities',
		'aiVsOverall',
	]);
	assert.equal(chart?.default, false);
	const split = node.description.properties.find((p) => p.name === 'splitIntoItems');
	assert.equal(split?.default, false);
});

test('package meets the community node verification basics', () => {
	assert.equal(pkg.license, 'MIT');
	assert.ok(pkg.keywords.includes('n8n-community-node-package'));
	assert.equal(pkg.dependencies, undefined);
	assert.ok(pkg.name.startsWith('n8n-nodes-'));
	assert.equal(pkg.n8n.strict, true);
	assert.deepEqual(pkg.n8n.nodes, ['dist/nodes/GscMagic/GscMagic.node.js']);
	assert.ok(existsSync(new URL('../nodes/GscMagic/gscmagic.svg', import.meta.url)));
});
