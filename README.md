# qwenwork-enterprise-sdk

TypeScript and JavaScript SDK for QwenWork Enterprise. Build applications that run AI sessions, use enterprise Agents, upload files, and manage enterprise resources with typed APIs, pagination, and streaming events.

[中文](README.zh-CN.md) · [npm](https://www.npmjs.com/package/qwenwork-enterprise-sdk) · [Examples](https://github.com/qwen-work/qwenwork-enterprise-sdk/tree/main/examples)

## Install

```sh
npm install qwenwork-enterprise-sdk
```

The default installation uses the stable `latest` channel. To try development builds, use `npm install qwenwork-enterprise-sdk@dev`. For a specific release, append its version, for example `@0.1.0`.

Supports Node.js 22+ (tested on 22 and 24), TypeScript 5.5+, ESM, and CommonJS. The App client also supports modern browsers. There are no runtime npm dependencies.

## Choose a client and credentials

| Client                                               | Use cases                                                       | Credentials        | Runtime                  |
| ---------------------------------------------------- | --------------------------------------------------------------- | ------------------ | ------------------------ |
| `QwenWorkApp` from `qwenwork-enterprise-sdk/app`     | User sessions, enterprise Agents, files, and scheduled tasks    | User Access Token  | Node.js or browser       |
| `QwenWorkAdmin` from `qwenwork-enterprise-sdk/admin` | Users, departments, applications, and enterprise administration | Enterprise API Key | Server-side Node.js only |

Before calling the SDK, obtain your enterprise API address and an authorized credential from your enterprise administrator or application authentication flow. The credential's permissions determine which resources you can access.

Set `baseURL` to the HTTPS origin, such as `https://your-api.example`, without an API path or query string. HTTP is allowed for loopback addresses during local development. Keep API Keys on the server; the Admin client cannot run in browsers or Web Workers.

## Create a session

```ts
import { QwenWorkApp } from 'qwenwork-enterprise-sdk/app';

const app = new QwenWorkApp({
  baseURL: 'https://your-api.example',
  accessToken: 'your-user-access-token',
});

const session = await app.sessions.create({
  initial_prompt: { text: 'Help me prepare a project plan' },
});
console.log(session.session_id, session.status);
```

`initial_prompt` starts automatically once the session is ready. The creation response confirms acceptance, not task completion. Do not send the same prompt again; use `app.sessions.prompts.create(session.session_id, { text: '...' })` for a later message.

For applications that manage changing credentials, replace `accessToken` with `tokenProvider: async ({ signal }) => token`, returning a token from your own authentication flow. Use exactly one of these options. The SDK does not obtain or refresh tokens, and a 401/403 response does not switch identities or trigger an automatic token refresh.

CommonJS is also supported: `const { QwenWorkApp } = require('qwenwork-enterprise-sdk/app')`.

## Read streamed events

Using the `app` and `session` created above:

```ts
const stream = await app.sessions.events.stream(
  session.session_id,
  {},
  {
    idleTimeout: 120_000,
  },
);

for await (const frame of stream) {
  if (frame.kind === 'known' && frame.event === 'session_event') {
    console.log(frame.data);
  }
}
```

Streams are asynchronous iterators. Unknown event names are preserved; subscription errors and premature EOF throw. `prompt_response` completes a turn, not the session. The default idle timeout is 120 seconds.

For recovery, save processed event IDs as strings and explicitly reopen the stream with `{ lastEventId: savedId }`. The SDK does not reconnect or resend prompts automatically. Breaking iteration, calling `stream.close()`, or aborting its `signal` closes the subscription without cancelling server-side work. See the [streaming example](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/app.ts) for processing and checkpoint handling.

## Use an enterprise Agent

The App client uses the same user token to discover available Agents and start managed sessions:

```ts
const agents = await app.managedAgents.list({ limit: 20 });
const agent = agents.data?.[0];
if (!agent) throw new Error('No available Agent');

const managedSession = await app.managedSessions.create({
  agent: { type: 'agent', id: agent.id, version: agent.version },
  initial_events: [
    { type: 'user.message', content: [{ type: 'text', text: 'Summarize this week' }] },
  ],
});
console.log(managedSession.id);
```

The initial message is already submitted. For later messages, use `app.managedSessions.events.send`; read history with `.events.list` or subscribe with `.events.stream`. Protocol version headers are supplied by the SDK.

Managed streams use `stream.lastEventId` as the resume checkpoint, which is distinct from the event ID in `frame.data.id`. Process events before advancing the iterator and deduplicate by event ID. A clean EOF only means the subscription closed; inspect session state and events to determine the task outcome. The [managed Agent examples](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/managed-agent.ts) cover follow-up messages, answering questions, and recovery.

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

The helper creates an upload session, uploads the bytes, and completes the upload. `UploadError` identifies the failed stage and any known upload session ID. Automatic multipart upload and resume are not included. To attach the uploaded file to a new session, pass `files: [{ path: file.path }]` inside `initial_prompt`; see the [upload example](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/app.ts).

## Admin calls and pagination

Run Admin code on your server:

```ts
import { QwenWorkAdmin } from 'qwenwork-enterprise-sdk/admin';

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
import { APIError } from 'qwenwork-enterprise-sdk';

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

## Help and contributing

Report reproducible problems through [GitHub Issues](https://github.com/qwen-work/qwenwork-enterprise-sdk/issues), including the SDK version and request ID, with credentials and sensitive data removed. For building, testing, or publishing the SDK, see [CONTRIBUTING](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/CONTRIBUTING.md).

## License

Copyright (c) QwenWork. Licensed under the [Apache License, Version 2.0](LICENSE). Generated client support code retains the [Hey API MIT notice](THIRD_PARTY_NOTICES.md).
