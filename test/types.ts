import { QwenWorkAdmin } from '../src/admin/index.js';
import {
  QwenWorkApp,
  type AgentsListParams,
  type AgentsListResponse,
  type AgentsRetrieveParams,
  type AgentsRetrieveResponse,
  type NativeSessionsCreateParams,
  type NativeSessionsEventsStreamResponse,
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
const managedParams: SessionsCreateParams = { agent: 'agent_a' };
app.sessions.create(managedParams);
// @ts-expect-error the former public resource has moved to sessions
void app.managedSessions;
// @ts-expect-error native parameters belong under native.sessions
app.sessions.create({ initial_prompt: { text: 'hello' } });
// @ts-expect-error Managed Agents parameters do not belong to the native protocol
app.native.sessions.create({ agent: 'agent_a' });
async function consumeManaged(stream: SessionsEventsStreamResponse) {
  const checkpoint: string | undefined = stream.lastEventId;
  void checkpoint;
  for await (const event of stream) {
    if (event.kind === 'known') {
      const id: string = event.data.id;
      void id;
    }
  }
}
void consumeManaged;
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
app.native.sessions.list({}, { idempotencyKey: 'wrong' });
// @ts-expect-error an absent server endpoint must not appear in SDK
admin.users.retrieve('user');
const invalid: NativeSessionsCreateParams = {
  initial_prompt: { text: 'hello' },
  // @ts-expect-error native sessions take a string Agent ID
  agent_id: { agent_id: 'a' },
};
void invalid;
app.native.sessions.create({
  initial_prompt: { text: 'hello' },
  agent_id: 'agent_a',
});
app.aiAssets.agents.preflight({ agent_id: 'agent_a' });
const agentListParams: AgentsListParams = { limit: 20 };
const agentPage: PromiseLike<AgentsListResponse> = app.agents.list(agentListParams);
void agentPage;
// @ts-expect-error the former App Agent resource has moved to agents
void app.managedAgents;
// @ts-expect-error App Agent types now use the Agents prefix
type PreviousAgentsListParams = import('../src/app/index.js').ManagedAgentsListParams;
app.native.sessions.modes.list({ signal: new AbortController().signal });
app.native.sessions.modes.list({ 'Accept-Language': 'zh-CN' }, { timeout: 5000 });
app.aiAssets.connectors.connection.retrieve('public', 'connector');
const fixedConnector = app.aiAssets.agentAuthorizations.versions.connectors.connection;
fixedConnector.retrieve('agent_a', 1, 'org', 'connector');
fixedConnector.retrieve('agent_a', 1, 'public', 'connector');
// @ts-expect-error the handler only accepts org and public connectors
fixedConnector.retrieve('agent_a', 1, 'personal', 'connector');
const agentRetrieveParams: AgentsRetrieveParams = { version: 2 };
const agentDetails: PromiseLike<AgentsRetrieveResponse> = app.agents.retrieve(
  'agent_a',
  agentRetrieveParams,
);
void agentDetails;
app.sessions.create({ agent: 'agent_a' });
app.sessions.create({
  agent: { type: 'agent', id: 'agent_a', version: 2 },
  initial_events: [{ type: 'user.message', content: [{ type: 'text', text: 'hello' }] }],
});
app.sessions.list({
  agent_id: 'agent_a',
  statuses: ['running'],
  'created_at[gte]': '2026-11-26T00:00:00Z',
});
app.sessions.update('session', { metadata: { add: 'value', remove: null } });
app.sessions.delete('session');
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
app.sessions.events.send('session', { events: [{ type: 'user.interrupt' }] });
app.sessions.events.send('session', {
  events: [
    {
      type: 'user.custom_tool_result',
      custom_tool_use_id: 'question',
      content: [{ type: 'text', text: '{"answers":["北京"]}' }],
    },
  ],
});
app.sessions.events.stream('session', { page: 'checkpoint' }, { lastEventId: 'checkpoint' });
// @ts-expect-error creation requires an Agent
app.sessions.create({});
app.sessions.events.send(
  'session',
  { events: [{ type: 'user.interrupt' }] },
  // The service accepts a caller-supplied UUID for event delivery.
  { idempotencyKey: '199b3474-ddba-49de-8fb7-5e81e8bb7f5e' },
);
// @ts-expect-error unsupported event types must not become public inputs
app.sessions.events.send('session', { events: [{ type: 'system.message' }] });
app.deployments.list({ limit: 10 });
admin.managedEnvironments.list();
admin.individualQuotaConfigs.retrieve('user', { timeout: 1000 });
app.quota.retrieve({ timeout: 1000 });
app.native.sessions.sandboxes.retrieve('sandbox', { session_id: 's' });
admin.resolvedUserQuotaQueries.create({ user_ids: ['user'] });
admin.resolvedUserQuotaQueries.create({
  body: { user_ids: ['user'] },
  query: { quota_domain: 'all' },
});
app.drive.directUploads.create(
  { path: 'docs/file.txt', size: 3 },
  { idempotencyKey: 'stable-key' },
);
app.native.sessions
  .list({ limit: 10 })
  .withResponse()
  .then(({ data, response, requestId }) => {
    void data.items;
    void response.status;
    void requestId;
  });
async function consume(stream: NativeSessionsEventsStreamResponse) {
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
