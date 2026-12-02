import { QwenWorkAdmin } from '../src/admin/index.js';
import {
  QwenWorkApp,
  type SessionsCreateParams,
  type SessionsEventsStreamResponse,
} from '../src/app/index.js';
const admin = new QwenWorkAdmin({ baseURL: 'https://example.test', apiKey: 'server' });
const app = new QwenWorkApp({
  baseURL: 'https://example.test',
  tokenProvider: async ({ signal }) => {
    signal.throwIfAborted();
    return 'member';
  },
});
// @ts-expect-error credentials cannot be combined
new QwenWorkApp({
  baseURL: 'https://example.test',
  accessToken: 'a',
  tokenProvider: async () => 'b',
});
// @ts-expect-error API keys are not app authentication
new QwenWorkApp({ baseURL: 'https://example.test', apiKey: 'secret' });
// @ts-expect-error a required idempotency key is a required argument
app.drive.directUploads.create({ path: 'docs/file.txt', size: 3 });
// @ts-expect-error reads cannot accept unsupported idempotency keys
app.sessions.list({}, { idempotencyKey: 'wrong' });
// @ts-expect-error an absent server endpoint must not appear in SDK
admin.users.retrieve('user');
const invalid: SessionsCreateParams = {
  initial_prompt: { text: 'hello' },
  // @ts-expect-error the native entrypoint no longer accepts managed_agent
  managed_agent: { agent_id: 'a' },
};
void invalid;
app.sessions.create({
  initial_prompt: { text: 'hello' },
  agent_id: 'agent_a',
});
app.aiAssets.agents.preflight({ agent_id: 'agent_a' });
app.managedAgents.list({ limit: 20 });
app.sessions.modes.list({ signal: new AbortController().signal });
app.sessions.modes.list({ 'Accept-Language': 'zh-CN' }, { timeout: 5000 });
app.aiAssets.connectors.connection.retrieve('public', 'connector');
const fixedConnector = app.aiAssets.agentAuthorizations.versions.connectors.connection;
fixedConnector.retrieve('agent_a', 1, 'org', 'connector');
// @ts-expect-error managed Agent versions can pin only organization connectors
fixedConnector.retrieve('agent_a', 1, 'public', 'connector');
app.managedAgents.retrieve('agent_a', { version: 2 });
app.managedSessions.create({ agent: 'agent_a' });
app.managedSessions.create({
  agent: { type: 'agent', id: 'agent_a', version: 2 },
  initial_events: [{ type: 'user.message', content: [{ type: 'text', text: 'hello' }] }],
});
app.managedSessions.list({
  agent_id: 'agent_a',
  statuses: ['running'],
  'created_at[gte]': '2026-11-26T00:00:00Z',
});
app.managedSessions.update('session', { metadata: { add: 'value', remove: null } });
app.managedSessions.delete('session');
admin.managedAgentReleaseRequests.list({ page: 1, page_size: 20 });
admin.managedAgents.offlineRequests.create(
  'agent_a',
  { expected_published_version: 'v2.0.0' },
  { idempotencyKey: 'offline-key' },
);
admin.managedAgents.rollbackRequests.create(
  'agent_a',
  {
    expected_published_version: 'v2.0.0',
    expected_publish_status: 'published',
    target_published_version: 'v1.0.0',
  },
  { idempotencyKey: 'rollback-key' },
);
admin.managedAgents.releaseRequests.decisions.create('agent_a', 'request', {
  decision: 'approved',
});
// @ts-expect-error approval uses the owner enum
admin.managedAgents.releaseRequests.decisions.create('agent_a', 'request', { decision: 'approve' });
app.managedSessions.events.send('session', { events: [{ type: 'user.interrupt' }] });
app.managedSessions.events.send('session', {
  events: [
    {
      type: 'user.custom_tool_result',
      custom_tool_use_id: 'question',
      content: [{ type: 'text', text: '{"answers":["北京"]}' }],
    },
  ],
});
app.managedSessions.events.stream('session', { page: 'checkpoint' }, { lastEventId: 'checkpoint' });
// @ts-expect-error creation requires an Agent
app.managedSessions.create({});
app.managedSessions.events.send(
  'session',
  { events: [{ type: 'user.interrupt' }] },
  // @ts-expect-error writes have no promised idempotency key
  { idempotencyKey: 'key' },
);
// @ts-expect-error unsupported event types must not become public inputs
app.managedSessions.events.send('session', { events: [{ type: 'system.message' }] });
// @ts-expect-error environment management has been retired upstream
admin.managedEnvironments.list();
app.drive.directUploads.create(
  { path: 'docs/file.txt', size: 3 },
  { idempotencyKey: 'stable-key' },
);
app.sessions
  .list({ limit: 10 })
  .withResponse()
  .then(({ data, response, requestId }) => {
    void data.items;
    void response.status;
    void requestId;
  });
async function consume(stream: SessionsEventsStreamResponse) {
  for await (const event of stream) {
    if (event.kind === 'known' && event.event === 'session_event') {
      const subtype: string | null = event.data.sub_type;
      void subtype;
    }
    if (event.kind === 'unknown') {
      const data: unknown = event.data;
      void data;
    }
    const id: string | undefined = event.id;
    void id;
  }
}
void consume;
