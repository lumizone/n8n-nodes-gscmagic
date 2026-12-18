# Changelog

All notable changes to this project will be documented in this file.

## 0.3.0 - 2026-12-18

### Added

- Five Google AI Visibility operations (all read-only, with optional PNG charts and filters for Search Type, Country, Device and Page):
  - **AI Visibility** (`report_ai_visibility`) — daily Google AI Overviews and AI Mode trend and period totals (Split Into Items emits `daily` rows).
  - **AI Pages** (`report_ai_pages`) — pages ranked by Google AI clicks, impressions or lowest CTR.
  - **AI Growth** (`report_ai_growth`) — largest page-level click gainers and losers between consecutive periods (Split Into Items emits losers and gainers with a `direction` field).
  - **AI Opportunities** (`report_ai_opportunities`) — high-impression Google AI pages below a configurable CTR threshold.
  - **AI vs Overall** (`report_ai_vs_overall`) — Google AI share of overall clicks and impressions for the same search type.
- **Search Analytics** now supports **Scope** (`overall` or `generativeAi`) and **Web Multimodal** (`webMultimodal`) search type under Options. When `Scope` is `generativeAi` and no dimensions are set, the default dimension switches to `date`.

## 0.2.0 - 2026-12-14

### Changed

- The node now uses the GSC Magic REST API (`GET /v1/tools`, `POST /v1/tools/{name}`) instead of the MCP endpoint (JSON-RPC over Streamable HTTP). The JSON-RPC and SSE code is gone.
- The credential field **Endpoint** is now **API URL**, with the default `https://api.gscmagic.com`. Its internal name is unchanged.
- API errors become n8n errors with the API's message and HTTP status; rate and plan limits show `Retry-After` in the error description.
- The credential test upgrades a plain-HTTP remote API URL to HTTPS, so clicking Test never sends the token in cleartext.
- A successful answer the node cannot read gives a clear error without an HTTP code, and an empty tool name (or `.` / `..`) is refused before any request.

### Migration

- Saved credentials migrate automatically: a trailing `/mcp` is dropped and `mcp.gscmagic.com` maps to `api.gscmagic.com`, in the node and in the credential test. Node operations and their fields are unchanged, so existing workflows run as they are.
- Self-hosted servers must run a GSC Magic release that has the REST API (`/v1`); older servers stop working with this version.

## 0.1.2 - 2026-11-08

### Fixed

- n8n verification lint findings: category (`Marketing & Content`), themed icon (light and dark), a declarative credential test (n8n's custom credential-test context only offers the deprecated request helper; a bad token shows n8n's generic Unauthorized there), n8n error classes (`NodeApiError`) instead of custom errors, removed `overrides`.

### Changed

- `npm run lint:scan` (part of `npm run verify`) runs the n8n scanner's exact ESLint gate on the source and the packed tarball.

## 0.1.1 - 2026-11-08

### Changed

- First release published from GitHub Actions with npm provenance (staged publishing).
- README links to the npm package and the source repository.

### Fixed

- The weekly traffic-drops example escapes page URLs before putting them into the e-mail HTML.

## 0.1.0 - 2026-11-08

### Added

- GSC Magic API credential (access token and endpoint) with a credential test that lists the available tools.
- GSC Magic node with the operations List Sites, Search Analytics, Traffic Drops, Quick Wins, Content Decay, Index Health, Inspect URL and Call Any Tool. All are read-only.
- Site picker backed by Search Console, with manual entry.
- Include Chart option that returns the PNG chart as binary data.
- Split Into Items option for list-like results.
- Friendly error for rejected tokens, pass-through of server errors and plan limits, Continue On Fail support.
- Usable as an AI tool in n8n agents.
- Example workflows and unit tests.
