# qwenwork-enterprise-sdk

TypeScript clients for QwenWork Enterprise: 211 Admin operations and 130 App HTTP/SSE operations. Includes typed resources, per-instance authentication, pagination, SSE and single-file OSS upload orchestration.

Contracts are pinned to the December 2 server baseline at `main@5a99a8752751`. GitHub Actions publishes `@dev` from main and beta/rc/latest from GitHub Releases. [中文说明](README.zh-CN.md) · [Spec](docs/specs/2026-11-16-typescript-sdk-spec.md) · [Plan and validation](docs/plans/2026-11-16-typescript-sdk-plan.md).

## Install and use

After the corresponding CI release succeeds:

```sh
npm install qwenwork-enterprise-sdk@latest
# Development channel:
npm install qwenwork-enterprise-sdk@dev
```

To evaluate a local checkout before publication:

```sh
npm ci
npm run build
npm pack
# In a separate consumer project:
npm install /path/to/qwenwork-enterprise-sdk-0.1.0-dev.0.tgz
```

Node 22/24; TypeScript 5.5+; ESM and CommonJS. The generator requires Node 22.18+. App clients also support modern browsers. Admin clients reject browser/worker construction.

```ts
import { QwenWorkAdmin } from 'qwenwork-enterprise-sdk/admin';
import { QwenWorkApp } from 'qwenwork-enterprise-sdk/app';

const admin = new QwenWorkAdmin({ baseURL: 'https://your-api.example', apiKey: 'server-key' });
const users = await admin.users.list({ page: 1, page_size: 20 });
const app = new QwenWorkApp({ baseURL: 'https://your-api.example', accessToken: 'member-token' });
const session = await app.sessions.create({ initial_prompt: { text: 'Summarize my files' } });
```

Use an HTTPS origin as `baseURL`; loopback HTTP is allowed for local development. App accepts either `accessToken` or `tokenProvider: async ({ signal }) => token`. Tokens are never automatically issued/refreshed and 401/403 never trigger identity changes. API keys belong only in server-side Admin code.

Resource methods preserve wire field names. Path arguments come first, then parameters, then request options. Mixed body/query/business headers use `{ body, query, headers }`; header-only operations accept the header object directly. See the [complete mapping](openapi/resources.json) and editor types.

```ts
const request = app.sessions.list({ limit: 20 });
const { data, response, requestId } = await request.withResponse();
// Awaiting request again reuses the same network operation; JSON body is consumed.
for await (const user of admin.users.iterate({ page_size: 50 })) { void user; }
```

The default total request timeout is 30 seconds, with at most two eligible retries. Override `timeout`, `maxRetries`, `signal`, `requestId` and supported `idempotencyKey` per request. Required keys are enforced in types and at runtime. Non-idempotent writes, authentication errors and business conflicts are never automatically replayed. Three builtin connector operations have contradictory upstream idempotency metadata: keys are required, but automatic retry is disabled.

Import common error classes from the root entry point. `APIError` retains status, code, details, requestId, headers, body and cause. Diagnostic callbacks receive metadata only. HTTP 200 partial-failure envelopes and unknown response values remain intact.

## Streams and uploads

```ts
const stream = await app.sessions.events.stream('session-id', {}, { lastEventId: '71' });
for await (const frame of stream) {
  if (frame.kind === 'known' && frame.event === 'session_event') { void frame.data; }
  // Persist frame.id only after processing the complete message boundary.
}
const file = await app.drive.uploadFile({
  file: new Blob(['hello'], { type: 'text/plain' }), path: '/docs/hello.txt',
}, { idempotencyKey: 'stable-upload-key', timeout: 120_000 });
```

SSE ids remain strings. Unknown event names produce `UnknownEvent`; premature EOF and subscription errors throw. `prompt_response` does not terminate a session. No automatic reconnect/replay; `close()`, abort or breaking iteration releases the subscription without cancelling server work. Default idle timeout: 120 seconds.

Uploads use create → credential-free HTTPS PUT → complete under one total deadline. PUT is not retried and never follows redirects or carries business credentials/cookies. Completed replays skip PUT. `UploadError` reports stage and known upload session id. Raw multipart operations remain available; automatic multipart/resume is outside this helper.

`path` is an absolute virtual drive file path such as `/docs/hello.txt`, not a local filesystem path. Relative paths are rejected by the server; the SDK does not rewrite them.

Managed execution uses the same user Access Token and origin. The SDK automatically sends the required protocol version headers.

```ts
const agents = await app.managedAgents.list({ limit: 20 });
const agent = agents.data?.[0];
if (!agent) throw new Error('No available Agent');
const session = await app.managedSessions.create({
  agent: { type: 'agent', id: agent.id, version: agent.version },
  initial_events: [{ type: 'user.message', content: [{ type: 'text', text: 'Summarize this week' }] }],
});
// The initial task is already accepted. Send later messages only when needed.
await app.managedSessions.events.send(session.id, {
  events: [{ type: 'user.message', content: [{ type: 'text', text: 'List the risks too' }] }],
});
```

| Capability | SDK methods |
| --- | --- |
| Admin configuration, versions, archive and access policies | `admin.managedAgents`, `admin.managedAgents.versions`, `admin.managedAgentPolicies` |
| Release requests and decisions | `admin.managedAgentReleaseRequests.list/iterate`, `admin.managedAgents.releaseRequests.decisions.create` |
| Offline and rollback requests | `admin.managedAgents.offlineRequests.create`, `admin.managedAgents.rollbackRequests.create` (idempotency key required) |
| Available Agents | `app.managedAgents.list/iterate/retrieve` |
| Managed sessions | `app.managedSessions.create/list/iterate/retrieve/update/delete` |
| Messages, interrupts, question answers | `app.managedSessions.events.send` |
| Event history and SSE | `app.managedSessions.events.list/iterate/stream` |

Managed SSE uses separate id-only checkpoint frames: persist `stream.lastEventId`, not the event's `frame.data.id`. Process events before continuing iteration and deduplicate by event ID. Explicitly reconnect with `{ lastEventId }` or query `{ page }`; page takes precedence. Clean EOF closes the subscription without proving task success; no `done` event is required. `session.error` remains a task event; subscription `error` throws `StreamError`. See [compiled creation, messaging, question-answer and recovery examples](examples/managed-agent.ts).

Migration: native creation now takes `sessions.create({ agent_id, initial_prompt })`. The old `managed_agent` field and Environment management/query endpoints were removed upstream; the server resolves its default runtime configuration. Use the new entrypoint's `agent.version` to pin a version. Existing `aiAssets.agents` queries, preflight and fixed-Agent connector authorization remain available as enterprise extensions. Managed session writes never automatically retry. Delete is soft deletion; archive, batched events, arbitrary tool results and token-delta streams are unsupported. Console-only publish/withdraw operations are not invented as OpenAPI methods.

File responses are `Response` objects: consume or cancel the body. Declared redirects remain manual. Browser `opaqueredirect` hides Location; use `drive.shares.download.retrieve` for an explicit download address.

## Development

```sh
npm run check                # generation, types, build and mock tests; no real environment
npm run test:mock            # mock/unit tests only; requires npm run build first
npm run test:integration     # real environment only; requires explicit URL and credentials
npm test                    # mock first, then integration; stops if mock tests fail
npm run format:check
npm run typecheck:current
npm run test:package
PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/ms-playwright" npx playwright install chromium firefox webkit
npm run test:browser
npm run test:standalone
```

Generation uses pinned local snapshots and a locked `@hey-api/openapi-ts` 0.99.0. No backend checkout/network schema is used during ordinary builds. Update inputs explicitly with `npm run sync-openapi -- --source CHECKOUT --commit FULL_SHA`, then generate and validate. Review [provenance](openapi/manifest.json) and the explicit [input corrections](scripts/normalize-openapi.mjs) for four connector and seven managed session operations whose embedded parameters are missing upstream.

`npm test` runs `test:mock` followed by `test:integration`; both use Node's built-in `node:test`. Arguments after `npm test --` are forwarded only to the integration stage. Locally, copy [`.env.example`](.env.example) to `.env.local`, fill in your authorized API key and QID, then run `npm test`. The integration stage automatically loads the SDK root file; mock tests do not. Existing environment variables take precedence, followed by CLI overrides. CI ignores the file and requires `QWENWORK_BASE_URL`, `QWENWORK_OPENAPI_API_KEY` and `QWENWORK_TEST_QID` as environment variables. The local file is Git-ignored and excluded from npm packages. Only an explicit local `--smoke` run may omit QID. `--qid` overrides the environment QID. Missing required configuration or enabled-test failures cause a nonzero exit; the integration stage is never silently skipped. Both stages can also be run independently.

GitHub Actions checks every PR with Node 22/24, TypeScript 5.5/5.9, generation, mock tests, package consumers, three browsers and real integration tests. Configure the required `SDK CI` status check on main to enforce the merge gate. After the same checks pass, main pushes publish `x.y.z-dev.<timestamp>` to `@dev`; a published GitHub Release selects an exact version and npm tag. Release title and Git tag must match, e.g. `release/0.1.0-rc` → `@rc`, `release/0.1.0-beta1` → `@beta1`, or `release/0.1.0` → `@latest`. See [CI, versions and required variables](docs/guides/ci-and-publishing.md). `npm run ci` runs the offline CI suite locally; `npm run check` and the standalone rebuild remain mock-only checks.

Integration covers Admin and App reads, isolated writes, uploads, native sessions and the Managed Agent lifecycle. Run `npm run test:integration -- --managed-only` for all 32 Managed Agent operations or `--smoke` for read-only discovery. After Web model access was granted, the December 2 stable run exercised 25 managed operations successfully and verified expected rejection responses on the other 7. The employee could select 15 Web models. Tests covered model replies, interactive questions, interruption and event-stream resumption. Governance and connector success paths need dedicated fixtures. The runner retains failures and pending cleanup in the 341-operation report. [Integration guide](docs/guides/manual-integration-testing.md) · [Stable results](docs/reports/2026-12-02-managed-agent-integration-validation.md).

There are no runtime npm dependencies. Publication targets `https://registry.npmjs.org/` with public access; the existing `UNLICENSED` terms remain unchanged. Registry ownership, publishing credentials and remaining acceptance need separate evidence. `prepublishOnly` rejects local publishing and incorrect branch/version/tag combinations; CI uses `npm run publish:ci`. Local `npm pack` remains available. Generated client support retains the [Hey API MIT notice](THIRD_PARTY_NOTICES.md).

Historical validation (2026-11-17, previous baseline): on Node 22.22.0, plain `npm test` loaded `.env.local` and passed 419 mock tests → 158 real integration scenarios, with 9 skipped and all owned fixtures cleaned. [Configuration validation](docs/plans/2026-11-16-typescript-sdk-plan.md) and [the earlier 339-operation report](docs/reports/2026-11-17-expanded-integration-validation.md) retain that evidence; those results do not cover the new operations.
