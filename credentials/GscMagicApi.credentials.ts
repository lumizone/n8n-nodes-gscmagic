import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class GscMagicApi implements ICredentialType {
	name = 'gscMagicApi';
	displayName = 'GSC Magic API';
	icon = {
		light: 'file:../nodes/GscMagic/gscmagic.svg',
		dark: 'file:../nodes/GscMagic/gscmagic.dark.svg',
	} as const;
	documentationUrl = 'https://gscmagic.com/integrations';

	properties: INodeProperties[] = [
		{
			displayName: 'Access Token',
			name: 'accessToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Token starting with gsm_. Create it in app.gscmagic.com under Connect, then Access tokens. A read-only token with an expiry date is recommended.',
		},
		{
			// Internal name kept from 0.1.x so saved credentials keep working.
			displayName: 'API URL',
			name: 'endpoint',
			type: 'string',
			default: 'https://api.gscmagic.com',
			required: true,
			description:
				'GSC Magic API address. Change it only for self-hosted installations or local testing. An address saved by an older version (https://mcp.gscmagic.com/mcp) keeps working. Remote addresses must use HTTPS: the node refuses others, and the credential test switches them to HTTPS.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.accessToken}}',
			},
		},
	};

	// Lists the tools (does not count against the plan). A bad token shows n8n's generic "Unauthorized".
	// The baseURL repeats the node's URL normalisation inline (a credential file cannot import node code):
	// trailing slashes and a trailing /mcp or /v1 are dropped, and the hosted MCP host maps to the API host.
	// Known divergences from normalizeApiUrl (test/description.test.ts lists them as documented exceptions):
	// - a URL with a query or hash keeps it here (the test request then fails); the node drops both;
	// - a lookalike host that contains "mcp.gscmagic.com" (e.g. mcp.gscmagic.com.example.net) is rewritten here to
	//   api.gscmagic.com.example.net; the node keeps the host as typed. Neither is GSC Magic.
	// A plain-HTTP remote address is upgraded to HTTPS here (the token never goes out in cleartext, even on Test);
	// the node itself refuses non-HTTPS remote URLs when it runs. Loopback HTTP is kept for local testing.
	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{$credentials.endpoint.trim().replace(/^http:\\/\\/(?!(localhost|127\\.0\\.0\\.1|\\[::1\\])(:|\\/|$))/i, "https://").replace(/\\/+$/, "").replace(/\\/(mcp|v1)$/i, "").replace(/\\/\\/mcp\\.gscmagic\\.com/i, "//api.gscmagic.com")}}',
			url: '/v1/tools',
			method: 'GET',
			headers: {
				Accept: 'application/json',
			},
			json: true,
			disableFollowRedirect: true,
		},
	};
}
