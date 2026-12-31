# qwenwork-enterprise-managed-agent-sdk

TypeScript and JavaScript SDK for QwenWork Enterprise. Build applications that run AI sessions, use enterprise Agents, upload files, and manage enterprise resources with typed APIs, pagination, and streaming events.

[中文](README.zh-CN.md) · [npm](https://www.npmjs.com/package/qwenwork-enterprise-managed-agent-sdk) · [Examples](https://github.com/qwen-work/qwenwork-enterprise-sdk/tree/main/examples)

## Install

```sh
npm install qwenwork-enterprise-managed-agent-sdk
```

The default installation uses the stable `latest` channel. To try development builds, use `npm install qwenwork-enterprise-managed-agent-sdk@dev`. For a specific release, append its version, for example `@0.1.3`.

Supports Node.js 22+ (tested on 22 and 24), TypeScript 5.5+, ESM, and CommonJS. The App client also supports modern browsers. There are no runtime npm dependencies.

## Choose a client and credentials

| Client                                                             | Use cases                                                       | Credentials        | Runtime                  |
| ------------------------------------------------------------------ | --------------------------------------------------------------- | ------------------ | ------------------------ |
| `QwenWorkApp` from `qwenwork-enterprise-managed-agent-sdk/app`     | User sessions, enterprise Agents, files, and scheduled tasks    | User Access Token  | Node.js or browser       |
| `QwenWorkAdmin` from `qwenwork-enterprise-managed-agent-sdk/admin` | Users, departments, applications, and enterprise administration | Enterprise API Key | Server-side Node.js only |

Before calling the SDK, obtain your enterprise API address and an authorized credential from your enterprise administrator or application authentication flow. The credential's permissions determine which resources you can access.

Set `baseURL` to the HTTPS origin, such as `https://your-api.example`, without an API path or query string. HTTP is allowed for loopback addresses during local development. Keep API Keys on the server; the Admin client cannot run in browsers or Web Workers.

## Create an Agent session

```ts
import { QwenWorkApp } from 'qwenwork-enterprise-managed-agent-sdk/app';

const app = new QwenWorkApp({
  baseURL: 'https://your-api.example',
  accessToken: 'your-user-access-token',
});

const agents = await app.agents.list({ limit: 20 });
const agent = agents.data?.[0];
if (!agent) throw new Error('No available Agent');

const session = await app.sessions.create({
  agent: { type: 'agent', id: agent.id, version: agent.version },
  initial_events: [
    { type: 'user.message', content: [{ type: 'text', text: 'Help me prepare a project plan' }] },
  ],
});
console.log(session.id, session.status);
```

`app.agents` and `app.sessions` use the supported Claude Managed Agents-compatible Agent, session, and event APIs. They call your QwenWork enterprise endpoint with your user token; the SDK supplies the protocol version headers. Use `app.agents.retrieve(agent.id, { version: agent.version })` to read a specific Agent version, or `app.agents.iterate({ limit: 20 })` to page through available Agents. The Agent loop runs on the platform. Compatibility is limited to the operations and fields exposed by this SDK.

The initial message is already submitted. Creation confirms acceptance, not task completion; do not send the same message again. Omit `initial_events` to create an idle session. For later messages:

```ts
await app.sessions.events.send(session.id, {
  events: [{ type: 'user.message', content: [{ type: 'text', text: 'Add a delivery schedule' }] }],
});
```

For applications that manage changing credentials, replace `accessToken` with `tokenProvider: async ({ signal }) => token`, returning a token from your own authentication flow. Use exactly one of these options. The SDK does not obtain or refresh tokens, and a 401/403 response does not switch identities or trigger an automatic token refresh.

CommonJS is also supported: `const { QwenWorkApp } = require('qwenwork-enterprise-managed-agent-sdk/app')`.

## Inspect deployments and runs

Use the same user token to list deployments for the Agent and look up recent runs by deployment ID.

```ts
const deployments = await app.deployments.list({ agent_id: agent.id, limit: 10 });
const deployment = deployments.data?.[0];
if (deployment) {
  const runs = await app.deploymentRuns.list({ deployment_id: deployment.id, limit: 10 });
  console.log(runs.data);
}
```

Session creation, event submission and manual deployment runs accept `{ idempotencyKey: crypto.randomUUID() }` as the final options argument. Generate a UUID once per operation and reuse it when retrying the same request. The SDK skips automatic retries for these writes when the key is absent.

## Read streamed events

Using the `app` and `session` created above:

```ts
const stream = await app.sessions.events.stream(session.id, {}, { idleTimeout: 120_000 });
try {
  for await (const frame of stream) {
    if (frame.kind === 'known') console.log(frame.event, frame.data);
  }
} finally {
  await stream.close();
  console.log('Resume checkpoint:', stream.lastEventId);
}
```

Streams are asynchronous iterators. Unknown event types are preserved. Use `stream.lastEventId` as the resume checkpoint, which is distinct from the event ID in `frame.data.id`. Process events before advancing the iterator, deduplicate by event ID, and persist the checkpoint to reopen with `{ lastEventId: savedCheckpoint }`.

A stream disconnection does not trigger reconnection or message replay. Breaking iteration, closing the stream, or aborting its `signal` closes the subscription without cancelling server-side work. A clean EOF only means the subscription closed; inspect session state and events to determine the task outcome. Use `app.sessions.events.list` for history. The [Agent examples](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/managed-agent.ts) cover follow-up messages, answering questions, and recovery.

## Use the QwenWork native protocol

`app.native.sessions` exposes QwenWork's native session API, including prompts, turns, files, and output. Both protocol entrypoints operate on the same underlying sessions and Agents; `native` describes the protocol, not a local execution environment.

```ts
const nativeSession = await app.native.sessions.create({
  agent_id: agent.id,
  initial_prompt: { text: 'Summarize this week' },
});
console.log(nativeSession.session_id);
```

`agent_id` is optional: omit it for an ordinary platform session, or supply an enterprise Agent ID to use its current executable version. `initial_prompt` is required and runs automatically after preparation. Later messages use `app.native.sessions.prompts.create(nativeSession.session_id, { text: '...' })`.

A session created through either protocol with an enterprise Agent can be accessed through the other protocol with the same session ID and authorized identity. An ordinary native session without an Agent is outside the Managed Agents protocol. Request and response shapes remain protocol-specific.

Native streams use `app.native.sessions.events.stream` and native event IDs as checkpoints; Managed Agents checkpoints are not interchangeable with them. The [native examples](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/app.ts) cover file attachments, turns, and native streaming.

## Upload a file

```ts
const file = await app.drive.uploadFile(
  {
    file: new Blob(['Project notes'], { type: 'text/plain' }),
    path: '/docs/notes.txt',
  },
  {
    idempotencyKey: 'unique-key-for-this-upload',
    timeout: 120_000,
  },
);
console.log(file.path);
```

In a browser, `file` can also be a `File` selected by the user. `path` is an absolute path in the user's virtual drive, not a local filesystem path. Use a distinct idempotency key for each logical upload and retain it when retrying that upload.

The helper creates an upload session, uploads the bytes, and completes the upload. `UploadError` identifies the failed stage and any known upload session ID. Automatic multipart upload and resume are not included. To attach the uploaded file with `app.native.sessions.create`, pass `files: [{ path: file.path }]` inside `initial_prompt`; see the [upload example](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/app.ts).

## Admin calls and pagination

Run Admin code on your server:

```ts
import { QwenWorkAdmin } from 'qwenwork-enterprise-managed-agent-sdk/admin';

const admin = new QwenWorkAdmin({
  baseURL: 'https://your-api.example',
  apiKey: 'your-server-api-key',
});

const page = await admin.users.list({ page: 1, page_size: 20 });
console.log(page);

for await (const user of admin.users.iterate({ page_size: 50 })) {
  console.log(user);
}
```

Use `.list()` to work with one page or `.iterate()` to fetch items across pages. Iteration fetches the next page as needed; `break` stops pagination. See [Admin examples](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/admin.ts) for writes and request options.

## Request options and errors

Resource methods take path arguments first, then parameters, then request options. Field names follow the API, such as `page_size` and `initial_prompt`. Editor completion provides parameter and response types; the [resource map](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/openapi/resources.json) lists available methods.

```ts
import { APIError } from 'qwenwork-enterprise-managed-agent-sdk';

try {
  const { data, requestId } = await app.sessions
    .list(
      { limit: 20 },
      {
        timeout: 15_000,
        maxRetries: 1,
      },
    )
    .withResponse();
  console.log(data, requestId);
} catch (error) {
  if (error instanceof APIError) {
    console.error(error.status, error.code, error.requestId);
  }
  throw error;
}
```

The default total request timeout is 30 seconds, with at most two retries for eligible operations. Set `timeout` and `maxRetries` on a client or per request; pass an `AbortSignal` as `signal` to cancel a call. Non-idempotent writes, authentication errors, and business conflicts are not retried automatically. Methods requiring an idempotency key enforce it in both types and runtime validation.

`APIError` exposes `status`, `code`, `details`, `requestId`, `headers`, `body`, and `cause`. Specialized classes include `AuthenticationError`, `PermissionDeniedError`, `RateLimitError`, `APITimeoutError`, and `APIAbortError`. Include the request ID when investigating a failed call.

`.withResponse()` also returns the raw `response`; its JSON body has already been consumed. Awaiting the same request object again reuses the same operation. For methods that return a file `Response`, consume or cancel its body. For browser downloads that need an explicit URL, use `app.drive.shares.download.retrieve`.

## Migration

If you use `qwenwork-enterprise-sdk`, install `qwenwork-enterprise-managed-agent-sdk` and update imports, including `/app` and `/admin`. The GitHub repository remains `qwen-work/qwenwork-enterprise-sdk`. When upgrading from `0.1.2`, only the Agent entrypoint and App Agent types below change; the session migration already applies in `0.1.2`.

| Previous API                                | Current API             |
| ------------------------------------------- | ----------------------- |
| `app.managedAgents.*`                       | `app.agents.*`          |
| App `ManagedAgents*` parameter/response types | App `Agents*`          |
| `app.managedSessions.*`                     | `app.sessions.*`        |
| `app.sessions.*`                            | `app.native.sessions.*` |
| `ManagedSessions*` parameter/response types | `Sessions*`             |
| `Sessions*` parameter/response types        | `NativeSessions*`       |

This is a breaking change to the JavaScript API. Move native calls under `app.native.sessions` before using the new `app.sessions`; do not pass native request bodies to the Managed Agents protocol. Existing server-side Agent and session IDs remain unchanged. `QwenWorkApp`, `QwenWorkAdmin`, and the other resource groups retain their names. Admin Agent management continues to use `admin.managedAgents` and its types from the `/admin` entrypoint.

## Help and contributing

Report reproducible problems through [GitHub Issues](https://github.com/qwen-work/qwenwork-enterprise-sdk/issues), including the SDK version and request ID, with credentials and sensitive data removed. For building, testing, or publishing the SDK, see [CONTRIBUTING](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/CONTRIBUTING.md).

## License

Copyright (c) QwenWork. Licensed under the [Apache License, Version 2.0](LICENSE). Generated client support code retains the [Hey API MIT notice](THIRD_PARTY_NOTICES.md).
