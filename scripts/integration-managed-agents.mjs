import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const textEvent = (text) => ({ type: 'user.message', content: [{ type: 'text', text }] });
const owned = (value, marker) => value?.metadata?.sdk_integration_run === marker;
const rejectStatus = (status) => (error) => error.status === status;
const connectorResource = 'aiAssets.agentAuthorizations.versions.connectors';

// This module is called by the real-environment runner. Its regression tests inject
// synthetic SDK clients; they never load credentials or stand in for live evidence.
export async function managedAgentChecks(ctx, admin, app, fixtures = {}) {
  const { run, read, checkResponse, report, persist, runId } = ctx;
  const step = (source, resource, request, verify = () => {}) =>
    run(`${source}.${resource}`, async (record) => {
      const result = await request().withResponse();
      const data = await checkResponse(source, resource, result, record);
      await verify(data);
      return data;
    });
  const skip = (source, resource, reason) =>
    run(`${source}.${resource}`, () => assert.fail('Skipped case executed'), { skip: reason });

  // Probe independently. A missing deployment is a FAIL, never a hardcoded skip.
  await read('admin', 'managedAgents.list', () => admin.managedAgents.list({ limit: 2 }));
  const options = await read('admin', 'managedAgents.options.list', () =>
    admin.managedAgents.options.list(),
  );
  await read('admin', 'managedAgentPolicies.list', () =>
    admin.managedAgentPolicies.list({ page_size: 2 }),
  );
  await read('admin', 'managedAgentReleaseRequests.list', () =>
    admin.managedAgentReleaseRequests.list({ page_size: 2 }),
  );
  let modes;
  if (app) {
    await read('assets', 'aiAssets.agents.list', () => app.aiAssets.agents.list({ limit: 2 }));
    modes = await read('sessions', 'native.sessions.modes.list', () =>
      app.native.sessions.modes.list(),
    );
    await read('managedSessions', 'sessions.list', () => app.sessions.list({ limit: 2 }));
  }

  const memberModes = new Set((modes?.items ?? []).map((mode) => mode.mode));
  const candidates = options?.models ?? [];
  const shared = candidates.filter((row) => memberModes.has(row.id));
  const pool = shared.length ? shared : candidates;
  const model = fixtures.model
    ? candidates.find((row) => row.id === fixtures.model)
    : (pool.find((row) => /flash/i.test(`${row.id} ${row.name}`)) ?? pool[0]);
  if (options)
    await run('managed-model-required', (record) => {
      record.adminModelCount = candidates.length;
      if (modes) {
        record.employeeModeCount = memberModes.size;
        record.matchingModelCount = shared.length;
      }
      assert.ok(
        model?.id,
        fixtures.model
          ? 'Configured model must be in the Admin Agent catalog'
          : 'At least one Admin Agent model is required',
      );
    });
  const fixture = {
    kind: 'managed-agent',
    marker: runId,
    name: `sdk-managed-${randomUUID()}`,
    status: 'NOT_NEEDED',
  };
  report.fixtures.push(fixture);
  let agent, sessionAgent, sessionFixture, policy;
  const sessions = new Set();
  const released = new Set();
  const sessionBounds = { 'created_at[gte]': new Date(Date.now() - 60_000).toISOString() };
  const agentBounds = { 'created_at[gte]': sessionBounds['created_at[gte]'] };
  const createSession = async (body, label = 'sessions.create') =>
    run(`managedSessions.${label}`, async (record) => {
      if (!sessionFixture) {
        sessionFixture = {
          kind: 'managed-sessions',
          agentId: sessionAgent.id,
          marker: runId,
          status: 'PENDING',
          sessionIds: [],
        };
        report.fixtures.push(sessionFixture);
        await persist();
      }
      const result = await retryRefusal(
        () =>
          app.sessions
            .create({
              ...body,
              metadata: { sdk_integration_run: runId, remove_me: 'yes' },
            })
            .withResponse(),
        'Already handling session start request for this user',
        [2000, 4000, 8000, 15000, 30000],
        400,
        'invalid_request_error',
      );
      assert.ok(result.data?.id, 'Created session must return an ID');
      sessions.add(result.data.id);
      sessionFixture.sessionIds = [...sessions];
      await persist();
      return checkResponse('managedSessions', 'sessions.create', result, record);
    });
  const deleteOwned = async (id) => {
    if (released.has(id)) return;
    let current;
    try {
      current = await app.sessions.retrieve(id);
    } catch (error) {
      if (error.status !== 404) throw error;
    }
    if (current) {
      assert.ok(
        owned(current, runId) && current.agent.id === sessionAgent.id,
        'Only owned sessions may be deleted',
      );
      await releaseSession(() => app.sessions.delete(id));
      await assert.rejects(
        app.sessions.retrieve(id),
        rejectStatus(404),
        'Deleted session must be unavailable',
      );
    }
    released.add(id);
    sessionFixture.deleted = released.size;
    await persist();
  };

  try {
    if (model) {
      fixture.status = 'PENDING';
      await persist();
      agent = await run('admin.managedAgents.create', async (record) => {
        const result = await admin.managedAgents
          .create({
            name: fixture.name,
            model: model.id,
            system:
              'Follow the user instructions exactly. For a city question use AskUserQuestion with Beijing and Shanghai options, wait for the answer, then reply with the chosen city. For other tasks reply briefly without tools.',
            metadata: { sdk_integration_run: runId },
          })
          .withResponse();
        fixture.agentId = result.data.id;
        await persist();
        const data = await checkResponse('admin', 'managedAgents.create', result, record);
        assert.equal(data.name, fixture.name, 'Agent name must roundtrip');
        assert.equal(data.model.id, model.id, 'Agent model must roundtrip');
        assert.ok(owned(data, runId), 'Agent ownership marker must roundtrip');
        return data;
      });
    } else
      await skip(
        'admin',
        'managedAgents.create',
        'Agent model options unavailable; see the prerequisite failure',
      );

    // Read all catalog pages before enabling the temporary allowlist. It can
    // hide published Agents and invalidate the member's pagination cursor.
    if (app) {
      const catalog = await read('assets', 'agents.list', () => app.agents.list({ limit: 50 }));
      sessionAgent = await selectAppAgent(ctx, app, {
        catalog,
        configured: fixtures.app,
        admin,
        memberModes,
        fallback: agent,
      });
    }
    if (agent) {
      await step(
        'admin',
        'managedAgents.retrieve',
        () => admin.managedAgents.retrieve(agent.id, { version: agent.version }),
        (data) => assert.equal(data.version, agent.version, 'Pinned Agent version must roundtrip'),
      );
      await run('managed-admin-pagination', async () => {
        const found = [];
        for await (const item of admin.managedAgents.iterate({ ...agentBounds, limit: 1 })) {
          if (owned(item, runId)) found.push(item.id);
        }
        assert.deepEqual(found, [agent.id], 'Pagination must find the owned Agent exactly once');
      });
      policy = ownedPolicy(ctx, admin, agent);
      await policy.enable();
      await ownedAgentBoundaries(ctx, admin, app, agent);
      if (app && sessionAgent !== agent) {
        await step(
          'assets',
          'aiAssets.agents.preflight',
          () => app.aiAssets.agents.preflight({ agent_id: agent.id, agent_version: agent.version }),
          (data) => assert.equal(data.ready, true, 'Owned Agent must be visible under its policy'),
        );
        // A failed removal leaves the member's effective access uncertain.
        if (!(await policy.remove())) sessionAgent = undefined;
        policy = undefined;
      }
    }
    if (app && sessionAgent) await nativeSessionCheck(ctx, app, sessionAgent.id);
    // Only the owned Agent is updated. Keep shared sessions on the preflighted version.
    const reference = sessionAgent && {
      type: 'agent',
      id: sessionAgent.id,
      version: sessionAgent.version,
    };
    const initial =
      app && sessionAgent
        ? await createSession({
            agent: reference,
            title: fixture.name,
          })
        : undefined;
    if (initial)
      await run('managed-idle-session', () => {
        assert.equal(initial.status, 'idle', 'An empty session must be idle');
        assert.equal(
          initial.agent.version,
          sessionAgent.version,
          'Session must pin the requested Agent version',
        );
      });
    if (agent) {
      const updated = await step(
        'admin',
        'managedAgents.update',
        () =>
          admin.managedAgents.update(agent.id, {
            version: agent.version,
            description: 'SDK integration V2',
          }),
        (data) => assert.ok(data.version > agent.version, 'Agent update must append a version'),
      );
      if (updated)
        await run('managed-stale-version-conflict', () =>
          assert.rejects(
            admin.managedAgents.update(agent.id, { version: agent.version, description: 'stale' }),
            rejectStatus(409),
            'Stale Agent update must return 409',
          ),
        );
      await step('admin', 'managedAgents.versions.list', () =>
        admin.managedAgents.versions.list(agent.id, { limit: 1 }),
      );
      await run('managed-version-pagination', async () => {
        const versions = [];
        for await (const item of admin.managedAgents.versions.iterate(agent.id, { limit: 1 }))
          versions.push(item.version);
        assert.ok(versions.includes(agent.version), 'History must retain V1');
        if (updated) assert.ok(versions.includes(updated.version), 'History must include V2');
        assert.equal(new Set(versions).size, versions.length, 'Version pagination must not repeat');
      });
    }
    if (app && sessionAgent) {
      await step('assets', 'aiAssets.agents.retrieve', () =>
        app.aiAssets.agents.retrieve(sessionAgent.id),
      );
      await step(
        'assets',
        'aiAssets.agents.preflight',
        () => app.aiAssets.agents.preflight({ agent_id: sessionAgent.id }),
        (data) => assert.equal(data.ready, true, 'Dependency-free test Agent must be ready'),
      );
      await step(
        'assets',
        'agents.retrieve',
        () => app.agents.retrieve(sessionAgent.id, { version: sessionAgent.version }),
        (data) =>
          assert.equal(
            data.version,
            sessionAgent.version,
            'App must read the pinned Agent version',
          ),
      );
      if (initial) {
        await step(
          'managedSessions',
          'sessions.retrieve',
          () => app.sessions.retrieve(initial.id),
          (data) =>
            assert.equal(
              data.agent.version,
              sessionAgent.version,
              'Existing session must retain its pinned Agent version',
            ),
        );
        await step('managedSessions', 'sessions.update', () =>
          app.sessions.update(initial.id, {
            title: `${fixture.name}-updated`,
            metadata: { remove_me: null, added: 'yes' },
          }),
        );
        await run('managed-session-metadata-readback', async () => {
          const data = await app.sessions.retrieve(initial.id);
          assert.equal(data.title, `${fixture.name}-updated`, 'Session title must roundtrip');
          assert.ok(owned(data, runId), 'Metadata patch must retain untouched keys');
          assert.equal(data.metadata.added, 'yes', 'Metadata patch must add keys');
          assert.ok(!('remove_me' in data.metadata), 'Null metadata values must delete keys');
        });
        await run('managed-session-pagination', async () => {
          const ids = [];
          for await (const item of app.sessions.iterate({
            agent_id: sessionAgent.id,
            agent_version: sessionAgent.version,
            ...sessionBounds,
            limit: 1,
          }))
            ids.push(item.id);
          assert.ok(
            ids.includes(initial.id),
            'Filtered session pagination must find the owned session',
          );
          assert.equal(new Set(ids).size, ids.length, 'Session pagination must not repeat');
        });
        const sent = await run('managedSessions.sessions.events.send', async (record) => {
          const result = await retryRefusal(
            () =>
              app.sessions.events
                .send(initial.id, {
                  events: [textEvent('Reply exactly SDK_MANAGED_OK.')],
                })
                .withResponse(),
            'runtime recovery is not confirmed; this prompt was not dispatched',
            [2000, 4000, 8000, 15000, 30000, 30000],
          );
          return checkResponse('managedSessions', 'sessions.events.send', result, record);
        });
        await run('managedSessions.sessions.events.stream', async (record) => {
          const result = await app.sessions.events
            .stream(initial.id, {}, { signal: AbortSignal.timeout(120_000), idleTimeout: 30_000 })
            .withResponse();
          record.httpStatus = result.response.status;
          record.requestId = result.requestId;
          const stream = result.data;
          try {
            // A live subscription can receive checkpoints forever on an empty session.
            // Opening the stream is independently verifiable after a rejected input.
            if (!sent) {
              record.executionCheck = 'input_not_acknowledged';
              return;
            }
            let message = false,
              idle = false;
            for await (const frame of stream) {
              assert.notEqual(
                frame.event,
                'session.error',
                'Managed execution must not emit a task error',
              );
              if (frame.event === 'agent.message') message = true;
              if (frame.event === 'session.status_idle' && message) {
                idle = true;
                break;
              }
            }
            assert.ok(
              message && idle,
              'SSE must observe a response followed by idle; EOF alone is not success',
            );
          } finally {
            await stream.close();
          }
        });
        await step('managedSessions', 'sessions.events.list', () =>
          app.sessions.events.list(initial.id, { limit: 1, order: 'asc' }),
        );
        await run(
          'managed-event-pagination-and-reconnect',
          async (record) => {
            const events = [];
            for await (const event of app.sessions.events.iterate(initial.id, {
              limit: 1,
              order: 'asc',
            }))
              events.push(event);
            assert.ok(
              events.some((e) => e.type === 'agent.message'),
              'Durable events must contain the model response',
            );
            assert.equal(
              new Set(events.map((e) => e.id)).size,
              events.length,
              'Event pages must not repeat',
            );
            // Consume the complete replay, including the trailing id-only checkpoint.
            // A local timer closes the idle subscription; it does not cancel the task.
            const first = await replayWindow(app, initial.id);
            assert.ok(first.checkpoint, 'Replay must expose an opaque checkpoint');
            assert.ok(
              events.every((e) => first.ids.includes(e.id)),
              'Replay must deliver every durable event before its checkpoint',
            );
            const resumed = await replayWindow(app, initial.id, { lastEventId: first.checkpoint });
            const prior = new Set(first.ids);
            assert.ok(
              resumed.ids.every((id) => !prior.has(id)),
              'Checkpoint reconnect must not replay acknowledged events',
            );
            record.eventCount = events.length;
          },
          sent ? {} : { skip: 'Event replay of a model response requires an acknowledged input' },
        );
        await run('managed-delete-pinned-session', () => deleteOwned(initial.id));
      }
      const active = await createSession(
        {
          agent: sessionAgent === agent ? agent.id : reference,
          title: `${fixture.name}-initial`,
          initial_events: [
            textEvent(
              'Ask me to choose a city using AskUserQuestion with Beijing and Shanghai options.',
            ),
          ],
        },
        'initial-event-question',
      );
      if (active) {
        await run('managed-question-answer', async () => {
          const question = await waitForEvent(
            app,
            active.id,
            (e) => e.type === 'agent.custom_tool_use' && e.name === 'AskUserQuestion',
          );
          const questions = question.input?.questions;
          assert.ok(
            Array.isArray(questions) && questions.length,
            'Question event must contain questions',
          );
          const answers = questions.map((q) => q.options?.[0]?.label ?? 'Beijing');
          const before = new Set();
          for await (const e of app.sessions.events.iterate(active.id, { limit: 100 }))
            before.add(e.id);
          await app.sessions.events.send(active.id, {
            events: [
              {
                type: 'user.custom_tool_result',
                custom_tool_use_id: question.id,
                content: [{ type: 'text', text: JSON.stringify({ answers }) }],
              },
            ],
          });
          await waitForEvent(
            app,
            active.id,
            (e) => e.type === 'agent.message' && !before.has(e.id),
          );
        });
        await run('managed-delete-question-session', () => deleteOwned(active.id));
      }
      const interruptible = await createSession(
        {
          agent: sessionAgent === agent ? agent.id : reference,
          title: `${fixture.name}-interrupt`,
          initial_events: [textEvent('Count from 1 to 1000, writing every number.')],
        },
        'interrupt-session',
      );
      if (interruptible) {
        await run('managed-interrupt', async () => {
          await app.sessions.events.send(interruptible.id, {
            events: [{ type: 'user.interrupt' }],
          });
          const until = Date.now() + 30_000;
          do {
            const state = await app.sessions.retrieve(interruptible.id);
            if (state.status === 'idle' || state.status === 'terminated') return;
            await delay(500);
          } while (Date.now() < until);
          assert.fail('Interrupted session must stop running');
        });
        await run('managed-delete-interrupted-session', () => deleteOwned(interruptible.id));
      }
    }
  } finally {
    if (sessionFixture)
      await run('managed-owned-session-cleanup', async () => {
        // A transport failure can lose the create acknowledgement. The per-run marker
        // restricts recovery to our sessions, including when the Agent is shared.
        let failure;
        try {
          for await (const item of app.sessions.iterate({
            agent_id: sessionAgent.id,
            ...sessionBounds,
            limit: 100,
          })) {
            if (owned(item, runId) && item.agent?.id === sessionAgent.id) sessions.add(item.id);
          }
        } catch (error) {
          failure = error;
        }
        for (const id of sessions) {
          try {
            await deleteOwned(id);
          } catch (error) {
            failure ??= error;
          }
        }
        if (failure) throw failure;
        sessionFixture.status = 'PASS';
        sessionFixture.deleted = released.size;
      });
    if (policy) await policy.remove();
    if (fixture.status === 'PENDING')
      await run('managed-owned-cleanup', async () => {
        const agents = [];
        for await (const item of admin.managedAgents.iterate({
          ...agentBounds,
          limit: 100,
          include_archived: true,
        })) {
          if (owned(item, runId) && item.name === fixture.name) agents.push(item);
        }
        if (fixture.agentId)
          assert.ok(
            agents.some((a) => a.id === fixture.agentId),
            'Known Agent must be identified before cleanup',
          );
        for (const item of agents) {
          await admin.managedAgents.archive(item.id);
          const archived = await admin.managedAgents.retrieve(item.id);
          assert.ok(archived.archived_at, 'Owned Agent must be archived');
        }
        fixture.status = 'PASS';
        fixture.archived = agents.length;
      });
  }
  await governanceChecks(ctx, admin, fixtures.governance);
  await connectorChecks(ctx, app, fixtures.connector);
  // Explicit dependency skips keep each missing positive path visible. A recorded
  // HTTP failure remains FAIL in operationCoverage even if dependent cases skip.
  for (const op of ctx.operations.filter(hasManagedScenario)) {
    if (
      report.cases.some(
        (c) =>
          c.requests?.some((r) => r.operation === op.operationId) ||
          c.name === `${op.source}.${op.resource}`,
      )
    )
      continue;
    await skip(
      op.source,
      op.resource,
      'Owned Agent/session prerequisite did not complete; see earlier cases',
    );
  }
}

async function selectAppAgent(ctx, app, { catalog, configured, admin, memberModes, fallback }) {
  if (!catalog && !configured?.agent_id) return;
  return ctx.run('managed-app-agent-selection', async (record) => {
    async function* candidates() {
      if (configured?.agent_id) {
        yield await app.agents.retrieve(configured.agent_id, {
          version: configured.agent_version,
        });
        return;
      }
      yield* catalog.data ?? [];
      if (catalog.next_page) yield* app.agents.iterate({ limit: 50, page: catalog.next_page });
    }
    for await (const item of candidates()) {
      const marked =
        item.id === configured?.agent_id ||
        item.metadata?.sdk_integration_fixture === 'true' ||
        /(?:^|[\s._-])(?:test|demo|e2e)(?:$|[\s._-])|测试|验收/i.test(item.name);
      if (
        !marked ||
        item.archived_at ||
        item.metadata?.sdk_integration_run ||
        item.tools?.length ||
        item.skills?.length ||
        item.mcp_servers?.length ||
        item.connectors?.length ||
        item.expert_kits?.length
      )
        continue;
      if (fallback && !configured?.agent_id) {
        // An automatically discovered fixture must be published, have no
        // custom instructions or private dependencies, and use an accessible model.
        if (item.system?.trim() || !memberModes.has(item.model?.id)) continue;
        const detail = await admin.managedAgents.retrieve(item.id);
        if (
          detail.publish_status !== 'published' ||
          !detail.owner_user_id ||
          detail.ma_personal_skills?.length ||
          detail.dependencies?.length
        )
          continue;
      }
      const selection = await app.aiAssets.agents.preflight({
        agent_id: item.id,
        agent_version: item.version,
      });
      if (selection.ready && !selection.dependencies?.length) {
        record.found = true;
        record.configured = Boolean(configured?.agent_id);
        return item;
      }
    }
    record.found = false;
    if (configured?.agent_id)
      assert.fail('Configured App fixture must be ready and dependency-free');
    return fallback;
  });
}

export function isManagedOperation(op) {
  return (
    /managed-agent/.test(op.path) || /ai-assets\/(agents|agent-authorizations)(\/|$)/.test(op.path)
  );
}

// Only operations exercised by this fixture can be blocked by its prerequisites.
// Other managed routes stay NOT_RUN in the full operation coverage report.
function hasManagedScenario({ resource }) {
  return (
    /^(managedAgentPolicies|managedAgentReleaseRequests|aiAssets\.(agents|agentAuthorizations))\./.test(
      resource,
    ) ||
    /^managedAgents\.(list|create|retrieve|update|archive|options\.list|versions\.list|offlineRequests\.create|releaseRequests\.decisions\.create|rollbackRequests\.create)$/.test(
      resource,
    ) ||
    /^agents\.(list|retrieve)$/.test(resource) ||
    /^sessions\.(list|create|retrieve|update|delete|events\.(list|send|stream))$/.test(resource)
  );
}

// An OpenAPI-created Agent has no Console publication or connector dependency.
// Exercise the server's domain errors even without external acceptance fixtures.
async function ownedAgentBoundaries(ctx, admin, app, agent) {
  const rejected = (name, request, status, code) =>
    ctx.run(name, () =>
      assert.rejects(
        request(),
        (error) => error.status === status && error.code === code,
        `Expected HTTP ${status} with ${code}`,
      ),
    );
  const opts = () => ({ idempotencyKey: randomUUID() });
  const expected = { expected_published_version: 'v2.0' };
  await rejected(
    'managed-unpublished-offline',
    () => admin.managedAgents.offlineRequests.create(agent.id, expected, opts()),
    409,
    'managed_agent_state_conflict',
  );
  await rejected(
    'managed-unpublished-rollback',
    () =>
      admin.managedAgents.rollbackRequests.create(
        agent.id,
        {
          ...expected,
          expected_publish_status: 'published',
          target_published_version: 'v1.0',
        },
        opts(),
      ),
    409,
    'managed_agent_state_conflict',
  );
  await rejected(
    'managed-unknown-release-decision',
    () =>
      admin.managedAgents.releaseRequests.decisions.create(agent.id, randomUUID(), {
        decision: 'rejected',
      }),
    404,
    'managed_agent_state_conflict',
  );
  if (!app) return;
  const api = app.aiAssets.agentAuthorizations.versions.connectors;
  const path = [agent.id, agent.version, 'org', randomUUID()];
  const attempt = randomUUID();
  const headers = { 'If-Match': '"sdk-absent"' };
  await rejected(
    'managed-unbound-connector-read',
    () => api.connection.retrieve(...path),
    404,
    'managed_manifest_invalid',
  );
  await rejected(
    'managed-unbound-connector-connect',
    () => api.connectSessions.create(...path, { headers }, opts()),
    404,
    'managed_manifest_invalid',
  );
  await rejected(
    'managed-unbound-connector-complete',
    () => api.authorizationAttempts.complete(...path, attempt, { headers, body: {} }, opts()),
    404,
    'managed_manifest_invalid',
  );
  await rejected(
    'managed-unknown-connector-attempt-cancel',
    () => api.authorizationAttempts.delete(...path, attempt, { headers }, opts()),
    412,
    'connector_authorization_conflict',
  );
}

function ownedPolicy(ctx, admin, agent) {
  const { run, checkResponse, report, persist, runId } = ctx;
  const name = `sdk-managed-policy-${randomUUID()}`;
  // The App employee can invoke only the Agent created by this run through this policy.
  const body = {
    name,
    description: runId,
    mode: 'allowlist',
    status: 'disabled',
    subject_scope: 'selected',
    resource_scope: 'selected',
    subjects: [{ subject_type: 'user', subject_id: ctx.qid }],
    resource_ids: [agent.id],
    surfaces: ['qwenwork_web'],
  };
  const fixture = { kind: 'managed-policy', name, status: 'PENDING' };
  async function enable() {
    report.fixtures.push(fixture);
    await persist();
    const key = randomUUID();
    const created = await run('admin.managedAgentPolicies.create', async (record) => {
      const result = await admin.managedAgentPolicies
        .create(body, { idempotencyKey: key })
        .withResponse();
      fixture.id = result.data.id;
      await persist();
      const data = await checkResponse('admin', 'managedAgentPolicies.create', result, record);
      assert.equal(data.status, 'disabled', 'Created test policy must remain disabled');
      return data;
    });
    if (!created) return;
    await run('managed-policy-idempotency', async () => {
      const replay = await admin.managedAgentPolicies.create(body, { idempotencyKey: key });
      assert.equal(replay.id, created.id, 'Same policy key and body must return the same ID');
      await assert.rejects(
        admin.managedAgentPolicies.create(
          { ...body, description: `${runId}-conflict` },
          { idempotencyKey: key },
        ),
        rejectStatus(409),
        'Changed payload must conflict',
      );
    });
    await run('admin.managedAgentPolicies.update', async (record) => {
      const result = await admin.managedAgentPolicies
        .update(created.id, { ...body, status: 'enabled', description: `${runId}-updated` })
        .withResponse();
      await checkResponse('admin', 'managedAgentPolicies.update', result, record);
      const page = await admin.managedAgentPolicies.list({ keyword: name, page_size: 100 });
      assert.ok(
        page.items.some(
          (p) =>
            p.id === created.id && p.description === `${runId}-updated` && p.status === 'enabled',
        ),
        'Employee-scoped policy must be enabled before creating App sessions',
      );
    });
  }
  async function remove() {
    return run('admin.managedAgentPolicies.delete', async () => {
      const page = await admin.managedAgentPolicies.list({ keyword: name, page_size: 100 });
      const matches = (page.items ?? []).filter(
        (p) =>
          p.name === name &&
          [runId, `${runId}-updated`, `${runId}-conflict`].includes(p.description),
      );
      if (fixture.id)
        assert.ok(
          matches.some((p) => p.id === fixture.id),
          'Known policy must be identified before deletion',
        );
      for (const item of matches) await admin.managedAgentPolicies.delete(item.id);
      const after = await admin.managedAgentPolicies.list({ keyword: name, page_size: 100 });
      assert.ok(!(after.items ?? []).some((p) => p.name === name), 'Owned policy must be removed');
      fixture.status = 'PASS';
      fixture.deleted = matches.length;
      return true;
    });
  }
  return { enable, remove };
}

async function replayWindow(app, id, options = {}) {
  const stream = await app.sessions.events.stream(
    id,
    {},
    { ...options, timeout: 15_000, idleTimeout: 10_000 },
  );
  const ids = [];
  let closed = false;
  const timer = setTimeout(() => {
    closed = true;
    void stream.close();
  }, 2000);
  try {
    for await (const frame of stream) {
      assert.notEqual(frame.event, 'session.error', 'Replayed task must not have failed');
      if (frame.data.id) ids.push(frame.data.id);
    }
  } catch (error) {
    if (!(closed && error.name === 'APIAbortError')) throw error;
  } finally {
    clearTimeout(timer);
    await stream.close();
  }
  return { ids, checkpoint: stream.lastEventId };
}

async function waitForEvent(app, id, matches) {
  const until = Date.now() + 120_000;
  do {
    for await (const event of app.sessions.events.iterate(id, {
      limit: 100,
      order: 'asc',
    })) {
      assert.notEqual(
        event.type,
        'session.error',
        'Managed task must not fail while waiting for an event',
      );
      if (matches(event)) return event;
    }
    await delay(1000);
  } while (Date.now() < until);
  assert.fail('Expected managed event did not arrive within 120 seconds');
}

// Only an explicit service refusal permits another attempt here. Timeouts,
// dropped acknowledgements and other 503s retain the original failure.
async function retryRefusal(request, publicMessage, intervals, status = 503, code) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      const reason = error.body?.error?.message ?? error.body?.message;
      if (
        error.status !== status ||
        (code && error.code !== code) ||
        reason !== publicMessage ||
        attempt >= intervals.length
      )
        throw error;
      await delay(intervals[attempt]);
    }
  }
}

async function releaseSession(remove) {
  try {
    await retryRefusal(
      remove,
      'Sandbox release is not confirmed; retry deletion later',
      [1000, 3000, 7000, 15000],
    );
  } catch (error) {
    if (error.status !== 404) throw error;
  }
}

async function nativeSessionCheck(ctx, app, agentId) {
  const name = `sdk-managed-native-${randomUUID()}`;
  const fixture = { kind: 'managed-native-session', name, status: 'PENDING' };
  ctx.report.fixtures.push(fixture);
  await ctx.persist();
  try {
    const created = await ctx.run('managed-native-agent-id', async (record) => {
      const result = await retryRefusal(
        () =>
          app.native.sessions
            .create({
              agent_id: agentId,
              name,
              ttl_seconds: 180,
              initial_prompt: { text: 'Reply with exactly SDK_NATIVE_OK and no other text.' },
            })
            .withResponse(),
        'Already handling session start request for this user',
        [2000, 4000, 8000, 15000],
        409,
        'CONCURRENT_OPERATION',
      );
      fixture.id = result.data.session_id;
      await ctx.persist();
      await ctx.checkResponse('sessions', 'native.sessions.create', result, record);
      assert.ok(fixture.id, 'Native managed creation must return a session ID');
      assert.ok(result.data.first_turn_id, 'Native managed creation must return the first turn ID');
      return result.data;
    });
    if (created)
      await ctx.run('managed-native-turn-completed', async (record) => {
        const until = Date.now() + 120_000;
        do {
          let response;
          try {
            response = await app.native.sessions.turns
              .retrieve(created.session_id, created.first_turn_id)
              .withResponse();
          } catch (error) {
            // A 202 reserves the first turn ID before the session worker persists it.
            if (error.status !== 404 || error.code !== 'NOT_FOUND') throw error;
            await delay(1000);
            continue;
          }
          const turn = response.data;
          assert.ok(!turn.error, 'Native managed turn must not contain an execution error');
          if (turn.ended_at && turn.final_message) {
            await ctx.checkResponse('sessions', 'native.sessions.turns.retrieve', response, record);
            assert.equal(turn.status, 'completed', 'Native managed turn must complete');
            assert.ok(
              turn.final_message.includes('SDK_NATIVE_OK'),
              'Native managed answer must contain the marker',
            );
            return;
          }
          await delay(1000);
        } while (Date.now() < until);
        assert.fail('Native managed turn did not finish within 120 seconds');
      });
  } finally {
    await ctx.run('managed-native-cleanup', async () => {
      const matches = [];
      for await (const s of app.native.sessions.iterate({ name, limit: 100 }))
        if (s.name === name) matches.push(s.session_id);
      if (fixture.id)
        assert.ok(
          matches.includes(fixture.id),
          'Known native session must be identified before cleanup',
        );
      for (const id of matches) await releaseSession(() => app.native.sessions.delete(id));
      const remaining = await app.native.sessions.list({ name, limit: 100 });
      assert.ok(
        !remaining.items.some((s) => s.name === name),
        'Owned native sessions must be removed',
      );
      fixture.status = 'PASS';
      fixture.deleted = matches.length;
    });
  }
}

async function governanceChecks(ctx, admin, config) {
  const resources = [
    'managedAgents.offlineRequests.create',
    'managedAgents.rollbackRequests.create',
    'managedAgents.releaseRequests.decisions.create',
  ];
  if (!config) {
    for (const resource of resources)
      await ctx.run(`admin.${resource}`, () => {}, {
        skip: 'Requires --managed-fixtures governance: a dedicated Console-published Agent with two published versions',
      });
    return;
  }
  const fixture = { kind: 'managed-release', status: 'NOT_NEEDED', agentId: config.agent_id };
  ctx.report.fixtures.push(fixture);
  const verified = await ctx.run('managed-governance-fixture', async () => {
    const agent = await admin.managedAgents.retrieve(config.agent_id);
    assert.equal(
      agent.metadata?.sdk_integration_fixture,
      'true',
      'Governance Agent must be explicitly marked as a test fixture',
    );
    assert.ok(
      config.expected_published_version &&
        config.target_published_version &&
        config.target_published_version !== config.expected_published_version,
      'Governance fixture needs distinct current and rollback versions',
    );
    const published = new Set();
    for await (const release of admin.managedAgentReleaseRequests.iterate({
      agent_id: config.agent_id,
      page_size: 100,
    }))
      if (release.kind === 'publish' && release.request_status === 'approved')
        published.add(release.display_version);
    assert.ok(
      published.has(config.expected_published_version) &&
        published.has(config.target_published_version),
      'Governance fixture must have approved publication records for both versions',
    );
    return true;
  });
  if (!verified) return;
  fixture.status = 'PENDING';
  await ctx.persist();
  try {
    for (const kind of ['offline', 'rollback']) {
      const resource = `managedAgents.${kind}Requests.create`;
      const method = admin.managedAgents[`${kind}Requests`].create;
      const body = {
        expected_published_version: config.expected_published_version,
        release_notes: ctx.runId,
        ...(kind === 'rollback'
          ? {
              expected_publish_status: 'published',
              target_published_version: config.target_published_version,
            }
          : {}),
      };
      const key = randomUUID();
      const request = await ctx.run(`admin.${resource}`, async (record) => {
        const result = await method(config.agent_id, body, { idempotencyKey: key }).withResponse();
        const data = await ctx.checkResponse('admin', resource, result, record);
        assert.equal(
          data.request_status,
          'pending_approval',
          'Dedicated Console Agent must require approval',
        );
        return data;
      });
      if (!request) break;
      await ctx.run(`managed-${kind}-request-replay`, async () => {
        const replay = await method(config.agent_id, body, { idempotencyKey: key });
        assert.equal(
          replay.request_id,
          request.request_id,
          'Release request replay must preserve identity',
        );
      });
      const rejected = await ctx.run(
        'admin.managedAgents.releaseRequests.decisions.create',
        async (record) => {
          const result = await admin.managedAgents.releaseRequests.decisions
            .create(config.agent_id, request.request_id, {
              decision: 'rejected',
              review_comment: ctx.runId,
            })
            .withResponse();
          const data = await ctx.checkResponse('admin', resources[2], result, record);
          assert.equal(data.request_status, 'rejected', 'Review must reject the owned request');
          return true;
        },
      );
      if (!rejected) break;
    }
  } finally {
    await ctx.run('managed-release-cleanup', async () => {
      for await (const request of admin.managedAgentReleaseRequests.iterate({
        agent_id: config.agent_id,
        page_size: 100,
      })) {
        if (request.release_notes === ctx.runId && request.request_status === 'pending_approval')
          await admin.managedAgents.releaseRequests.decisions.create(
            config.agent_id,
            request.request_id,
            { decision: 'rejected', review_comment: ctx.runId },
          );
      }
      for await (const request of admin.managedAgentReleaseRequests.iterate({
        agent_id: config.agent_id,
        page_size: 100,
      }))
        assert.ok(
          request.release_notes !== ctx.runId || request.request_status === 'rejected',
          'Owned release requests must be rejected; published configuration stays unchanged',
        );
      fixture.status = 'PASS';
    });
  }
}

async function connectorChecks(ctx, app, config) {
  const resources = [
    'connection.retrieve',
    'connectSessions.create',
    'authorizationAttempts.complete',
    'authorizationAttempts.delete',
  ];
  if (!config || !app) {
    for (const resource of resources)
      await ctx.run(`assets.${connectorResource}.${resource}`, () => {}, {
        skip: 'Requires --managed-fixtures connector: dedicated fixed Agent dependency and API-key test account',
      });
    return;
  }
  const path = [config.agent_id, config.agent_version, config.origin, config.connector_id];
  const api = app.aiAssets.agentAuthorizations.versions.connectors;
  const fixture = { kind: 'managed-connector-attempt', status: 'NOT_NEEDED' };
  ctx.report.fixtures.push(fixture);
  let baseline;
  const ready = await ctx.run(`assets.${connectorResource}.connection.retrieve`, async (record) => {
    assert.equal(config.origin, 'org', 'Managed connector dependencies must use org origin');
    assert.equal(
      config.disposable,
      true,
      'Connector fixture must explicitly authorize a disposable external test connection',
    );
    assert.ok(config.api_key, 'API-key connector fixture requires its test credential');
    const result = await api.connection.retrieve(...path).withResponse();
    baseline = await ctx.checkResponse(
      'assets',
      `${connectorResource}.connection.retrieve`,
      result,
      record,
    );
    assert.ok(
      baseline.state_available &&
        baseline.can_authorize &&
        !baseline.user_enabled &&
        !baseline.connected &&
        !baseline.attempt_id &&
        !baseline.operation_pending &&
        !baseline.cleanup_pending,
      'Connector fixture must be disabled and have no existing connection or pending work',
    );
    assert.equal(baseline.auth_type, 'key', 'Automated fixture must use API-key authorization');
    // Successful completion clears the attempt and creates a shared connection.
    // Its cleanup uses the ordinary disconnect API, so verify access up front.
    await app.aiAssets.connectors.connection.retrieve(config.origin, config.connector_id);
    return true;
  });
  if (!ready) return;
  fixture.status = 'PENDING';
  await ctx.persist();
  let key = randomUUID();
  let headers = { 'If-Match': baseline.auth_revision };
  let attempt;
  async function cleanAttempt() {
    attempt ??= await api.connectSessions.create(...path, { headers }, { idempotencyKey: key });
    const current = await api.connection.retrieve(...path);
    assert.ok(
      !current.connected || current.authorized_attempt_id === attempt.attempt_id,
      'Cleanup must not revoke another authorization attempt',
    );
    if (current.connected) {
      await app.aiAssets.connectors.connection.delete(
        config.origin,
        config.connector_id,
        { headers: { 'If-Match': current.auth_revision } },
        { idempotencyKey: randomUUID() },
      );
    } else if (current.attempt_id) {
      assert.equal(
        current.attempt_id,
        attempt.attempt_id,
        'Cleanup must not cancel another attempt',
      );
      await api.authorizationAttempts.delete(
        ...path,
        attempt.attempt_id,
        { headers: { 'If-Match': current.auth_revision } },
        { idempotencyKey: randomUUID() },
      );
    }
    const until = Date.now() + 30_000;
    do {
      const after = await api.connection.retrieve(...path);
      if (
        !after.connected &&
        !after.attempt_id &&
        !after.cleanup_pending &&
        !after.operation_pending
      )
        return after;
      await delay(500);
    } while (Date.now() < until);
    assert.fail('Owned authorization must be fully cleaned within 30 seconds');
  }
  try {
    attempt = await ctx.run(
      `assets.${connectorResource}.connectSessions.create`,
      async (record) => {
        const result = await api.connectSessions
          .create(...path, { headers }, { idempotencyKey: key })
          .withResponse();
        fixture.attemptId = result.data.attempt_id;
        await ctx.persist();
        return ctx.checkResponse(
          'assets',
          `${connectorResource}.connectSessions.create`,
          result,
          record,
        );
      },
    );
    if (attempt) {
      const cancelled = await ctx.run(
        `assets.${connectorResource}.authorizationAttempts.delete`,
        cleanAttempt,
      );
      if (!cancelled) return;
      // A separate attempt verifies completion; do not complete a cancelled one.
      key = randomUUID();
      headers = { 'If-Match': cancelled.auth_revision };
      attempt = undefined;
      attempt = await ctx.run('managed-connector-completion-attempt', () =>
        api.connectSessions.create(...path, { headers }, { idempotencyKey: key }),
      );
      if (!attempt) return;
      fixture.attemptId = attempt.attempt_id;
      await ctx.persist();
      await ctx.run(
        `assets.${connectorResource}.authorizationAttempts.complete`,
        async (record) => {
          const result = await api.authorizationAttempts
            .complete(
              ...path,
              attempt.attempt_id,
              { headers: { 'If-Match': attempt.auth_revision }, body: { api_key: config.api_key } },
              { idempotencyKey: randomUUID() },
            )
            .withResponse();
          const data = await ctx.checkResponse(
            'assets',
            `${connectorResource}.authorizationAttempts.complete`,
            result,
            record,
          );
          assert.equal(data.connected, true, 'Test connector authorization must complete');
        },
      );
    }
  } finally {
    await ctx.run('managed-connector-cleanup', async () => {
      await cleanAttempt();
      fixture.status = 'PASS';
    });
  }
}
