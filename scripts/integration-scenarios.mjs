import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ConflictError, NotFoundError } from '../dist/esm/admin/index.js';

const method = (client, resource) => resource.split('.').reduce((value, key) => value[key], client);
const items = (data) => (Array.isArray(data) ? data : (data?.items ?? data?.data ?? []));

// This explicit allowlist avoids treating every GET as a cheap, side-effect-free probe.
export const adminReads = [
  'adminMenuPermissions.list',
  'adminRoles.list',
  'aiLogs.list',
  'analytics.dashboard.latestDs.retrieve',
  'analytics.usage.latestDs.retrieve',
  'auditLogs.list',
  'auditLogs.search.retrieve',
  'clientAppVersions.list',
  'clientDownloads.list',
  'clientFeedback.list',
  'connectorAccessPolicy.retrieve',
  'connectorCategories.list',
  'connectorPolicies.list',
  'directorySync.sources.list',
  'environmentPackages.list',
  'environmentVariables.list',
  'expertSuiteCategories.list',
  'expertSuitePolicies.list',
  'expertSuiteUploadReviews.list',
  'forceLogoutTasks.list',
  'hookPolicies.list',
  'imChannels.list',
  'individualQuotaConfigs.list',
  'joinRequests.list',
  'mailServers.current.retrieve',
  'mailTemplates.list',
  'meteringPolicy.retrieve',
  'modelPolicies.list',
  'networkRanges.retrieve',
  'openPlatform.apps.list',
  'organization.accessDomain.retrieve',
  'personalization.configs.homepage.retrieve',
  'personalization.configs.inputPlaceholder.retrieve',
  'personalization.configs.login.retrieve',
  'personalization.policyGroups.list',
  'quotaPolicies.list',
  'seatRequests.list',
  'sensitiveWordLibraries.list',
  'skillCategories.list',
  'skillPolicies.list',
  'skillUploadReviews.list',
  'trustedDevicePolicies.list',
  'trustedDeviceRequests.list',
  'trustedDevices.list',
  'trustedDevices.importTemplate.retrieve',
  'userGroups.list',
  'userLogs.list',
  'aiLogs.export.retrieve',
  'userLogs.export.retrieve',
  'trustedDevices.export.retrieve',
];

export const appReads = [
  ['sessions', 'native.sessions.pinned.list'],
  ['sessions', 'native.sessions.recent.list'],
  ['sessions', 'native.sessions.modes.list'],
  ['scheduler', 'scheduler.executions.list'],
  ['scheduler', 'scheduler.sessionGroups.list'],
  ['scheduler', 'scheduler.tasks.list'],
  ['assets', 'aiAssets.builtinConnectors.list'],
  ['assets', 'aiAssets.connectors.list'],
  ['assets', 'aiAssets.expertKitSubmissions.list'],
  ['assets', 'aiAssets.expertKits.list'],
  ['assets', 'aiAssets.installations.list'],
  ['assets', 'aiAssets.skillSubmissions.list'],
  ['assets', 'aiAssets.skills.list'],
  ['assets', 'billings.list'],
  ['assets', 'quota.retrieve'],
  ['drive', 'drive.artifacts.list'],
  ['drive', 'drive.artifacts.capabilities.retrieve'],
  ['drive', 'drive.artifacts.categories.retrieve'],
  ['drive', 'drive.search.list'],
  ['drive', 'drive.search.head'],
  ['feedback', 'feedback.history.list'],
];

export async function expandedReads(context, client, plane) {
  const { read, run, runId, documentFor, operations } = context;
  const results = new Map();
  const until = new Date();
  const window = {
    from: new Date(until.getTime() - 3600_000).toISOString(),
    to: until.toISOString(),
  };
  const entries = plane === 'admin' ? adminReads.map((resource) => ['admin', resource]) : appReads;
  for (const [source, resource] of entries) {
    const entry = operations.find((row) => row.source === source && row.resource === resource);
    const document = await documentFor(source);
    const path = document.paths[entry.path];
    const operation = path[entry.method.toLowerCase()];
    const parameters = [...(path.parameters ?? []), ...(operation.parameters ?? [])].filter(
      (p) => p.in === 'query',
    );
    const query = {};
    // Bound list reads without fabricating resource identifiers or business filters.
    for (const parameter of parameters) {
      if (parameter.name === 'page' && parameter.schema.type === 'integer') query.page = 1;
      if (['page_size', 'limit'].includes(parameter.name))
        query[parameter.name] = parameter.schema.enum?.[0] ?? 2;
    }
    if (
      ['auditLogs.list', 'auditLogs.search.retrieve', 'aiLogs.list', 'userLogs.list'].includes(
        resource,
      )
    )
      Object.assign(query, window);
    if (resource === 'clientFeedback.list') Object.assign(query, { page: 1, page_size: 10 });
    // Submission APIs offer page and cursor modes; do not combine both modes.
    if (/^aiAssets\.(skill|expertKit)Submissions\.list$/.test(resource)) delete query.limit;
    if (resource === 'drive.search.list' || resource === 'drive.search.head') query.q = runId;
    if (resource === 'sensitiveWordLibraries.list') query.include_keywords = false;
    if (resource.endsWith('.export.retrieve')) {
      if (resource === 'trustedDevices.export.retrieve') query.keyword = runId;
      else Object.assign(query, window, { q: runId });
    }
    const data = await read(source, resource, () =>
      method(client, resource)(...(parameters.length ? [query] : [])),
    );
    results.set(resource, data);
  }
  if (plane === 'admin') {
    const ds = results.get('analytics.dashboard.latestDs.retrieve')?.ds;
    await read(
      'admin',
      'analytics.dashboard.overview.retrieve',
      () => client.analytics.dashboard.overview.retrieve({ ds, period: '7d' }),
      {
        skip: ds ? false : 'No analytics snapshot exists for this environment',
      },
    );
    const usageDS = results.get('analytics.usage.latestDs.retrieve')?.ds;
    const usage = await read(
      'admin',
      'analytics.usage.members.list',
      () =>
        client.analytics.usage.members.list({ ds: usageDS, period: '7d', page: 1, page_size: 2 }),
      {
        skip: usageDS ? false : 'No usage snapshot exists for this environment',
      },
    );
    const parent = context.departments?.items?.find((item) => item.parent_id === null);
    await read(
      'admin',
      'analytics.usage.departments.list',
      () =>
        client.analytics.usage.departments.list({
          ds: usageDS,
          period: '7d',
          department_id: [parent.department_id],
        }),
      { skip: usageDS && parent ? false : 'Requires a usage snapshot and root department' },
    );
    const member = items(usage)[0];
    await read(
      'admin',
      'analytics.usage.members.dailyTrend.retrieve',
      () =>
        client.analytics.usage.members.dailyTrend.retrieve(member.user_id, {
          ds: usageDS,
          period: '7d',
        }),
      { skip: member?.user_id ? false : 'No usage member is available' },
    );
    for (const [list, detail, idKey] of [
      ['aiLogs.list', 'aiLogs.retrieve', 'event_id'],
      ['userLogs.list', 'userLogs.retrieve', 'event_id'],
      ['forceLogoutTasks.list', 'forceLogoutTasks.retrieve', 'id'],
    ]) {
      const item = items(results.get(list))[0];
      await read('admin', detail, () => method(client, detail)(item[idKey]), {
        skip: item?.[idKey] ? false : `No visible ${list} fixture`,
      });
    }
  } else {
    for (const [list, detail] of [
      ['aiAssets.skills.list', 'aiAssets.skills.retrieve'],
      ['aiAssets.expertKits.list', 'aiAssets.expertKits.retrieve'],
      ['aiAssets.connectors.list', 'aiAssets.connectors.retrieve'],
    ]) {
      const value = items(results.get(list))[0];
      const item = value?.resource ?? value;
      await read('assets', detail, () => method(client, detail)(item.origin, item.id), {
        skip: item?.id && item?.origin ? false : `No visible ${list} fixture`,
      });
    }
    // Catalog IDs may be upstream slugs. State APIs require the installation's UUID identity.
    const installed = items(results.get('aiAssets.installations.list')).map(
      (item) => item.resource ?? item,
    );
    const stateful = installed.find(
      (item) => /^[0-9a-f-]{36}$/i.test(item.id) && item.origin && item.resource_type,
    );
    const connector = installed.find(
      (item) =>
        /^[0-9a-f-]{36}$/i.test(item.id) && item.origin && item.resource_type === 'connector',
    );
    await read(
      'assets',
      'aiAssets.preferences.retrieve',
      () =>
        client.aiAssets.preferences.retrieve(stateful.resource_type, stateful.origin, stateful.id),
      {
        skip: stateful
          ? false
          : 'No installed UUID asset exists for state queries; catalog slugs are not state IDs',
      },
    );
    await read(
      'assets',
      'aiAssets.connectors.connection.retrieve',
      () => client.aiAssets.connectors.connection.retrieve(connector.origin, connector.id),
      {
        skip: connector ? false : 'No installed UUID connector exists for connection-state queries',
      },
    );
    for (const resource of ['aiAssets.skillSubmissions', 'aiAssets.expertKitSubmissions']) {
      const item = items(results.get(`${resource}.list`))[0];
      await read(
        'assets',
        `${resource}.retrieve`,
        () => method(client, `${resource}.retrieve`)(item.id),
        {
          skip: item?.id
            ? false
            : 'No owned submission exists; uploads/reviews need separate fixtures',
        },
      );
    }
    const builtin = items(results.get('aiAssets.builtinConnectors.list'))[0];
    await read(
      'assets',
      'aiAssets.builtinConnectors.retrieve',
      () => client.aiAssets.builtinConnectors.retrieve(builtin.builtin_key),
      { skip: builtin?.builtin_key ? false : 'No built-in connector is available' },
    );
  }
  // Negative-path assertions never stand in for successful operation coverage.
  await run(`${plane}-invalid-pagination`, async () => {
    const request =
      plane === 'admin'
        ? client.users.list({ page: 0 })
        : client.native.sessions.list({ limit: 101 });
    await assert.rejects(request, (error) => [400, 422].includes(error.status));
  });
}

export async function adminFixtures(context, admin) {
  const { run, checkResponse, report, persist } = context;
  for (const resource of [
    'userGroups',
    'skillCategories',
    'connectorCategories',
    'expertSuiteCategories',
  ]) {
    const category = resource.endsWith('Categories');
    const name = `sdk-test-${randomUUID()}`;
    const updatedName = `${name}-updated`;
    const fixture = category
      ? { name }
      : { name, members: [], description: 'SDK integration owned empty group' };
    const client = admin[resource];
    const journal = { kind: resource, status: 'PENDING', names: [name, updatedName] };
    report.fixtures.push(journal);
    await persist();
    let created;
    try {
      created = await run(`admin-${resource}-create`, async (record) => {
        const response = await client
          .create(fixture, { idempotencyKey: randomUUID() })
          .withResponse();
        journal.id = response.data.category_id ?? response.data.id;
        await persist();
        const data = await checkResponse('admin', `${resource}.create`, response, record);
        assert.ok(journal.id, 'Fixture creation must return an ID');
        assert.equal(data.name, name, 'Fixture name must round trip');
        return data;
      });
      await run(
        `admin-${resource}-update-readback`,
        async (record) => {
          const body = category
            ? { name: updatedName, expected_revision: created.revision }
            : { ...fixture, name: updatedName };
          await checkResponse(
            'admin',
            `${resource}.update`,
            await client.update(journal.id, body).withResponse(),
            record,
          );
          const page = await client.list({ keyword: name, page_size: 100 });
          const found = items(page).find((item) => (item.category_id ?? item.id) === journal.id);
          assert.equal(found?.name, updatedName, 'Updated fixture must be readable');
          if (category) {
            assert.ok(found.revision > created.revision, 'Category revision must advance');
            await assert.rejects(
              client.update(journal.id, { name, expected_revision: created.revision }),
              (error) => error instanceof ConflictError,
            );
          }
        },
        { skip: created ? false : 'Fixture creation failed; dependent update cannot run' },
      );
    } finally {
      await run(`admin-${resource}-delete-readback`, async () => {
        const page = await client.list({ keyword: name, page_size: 100 });
        const owned = items(page).filter((item) => journal.names.includes(item.name));
        if (journal.id)
          assert.ok(
            owned.some((item) => (item.category_id ?? item.id) === journal.id),
            'Known fixture must be found before cleanup',
          );
        for (const item of owned) await client.delete(item.category_id ?? item.id);
        const remaining = await client.list({ keyword: name, page_size: 100 });
        assert.ok(
          !items(remaining).some((item) => journal.names.includes(item.name)),
          'Owned fixture must be removed',
        );
        journal.status = 'PASS';
        journal.deleted = owned.length;
      });
    }
  }
}

export async function schedulerFixture(context, app) {
  const { run, read, checkResponse, report, persist } = context;
  const name = `sdk-test-${randomUUID()}`;
  const journal = { kind: 'scheduler', status: 'PENDING', names: [name, `${name}-updated`] };
  report.fixtures.push(journal);
  await persist();
  const tasks = app.scheduler.tasks;
  let created;
  try {
    created = await run('scheduler-create-paused-task', async (record) => {
      const response = await tasks
        .create({
          name,
          status: 'paused',
          trigger: {
            kind: 'at',
            spec: { fire: new Date(Date.now() + 7 * 86400_000).toISOString() },
          },
          target: {
            kind: 'cloud_session',
            payload: { prompt: 'SDK integration fixture; should be deleted before execution.' },
          },
        })
        .withResponse();
      journal.id = response.data.id;
      await persist();
      const data = await checkResponse('scheduler', 'scheduler.tasks.create', response, record);
      assert.equal(data.status, 'paused', 'Task must start paused');
      assert.equal(data.name, name, 'Task name must match');
      return data;
    });
    if (created) {
      await read('scheduler', 'scheduler.tasks.retrieve', () => tasks.retrieve(journal.id));
      await run('scheduler-update-resume-pause', async (record) => {
        await checkResponse(
          'scheduler',
          'scheduler.tasks.update',
          await tasks.update(journal.id, { name: journal.names[1] }).withResponse(),
          record,
        );
        await checkResponse(
          'scheduler',
          'scheduler.tasks.resume',
          await tasks.resume(journal.id).withResponse(),
          record,
        );
        assert.equal(
          (await tasks.retrieve(journal.id)).status,
          'active',
          'Resume must activate the future task',
        );
        await checkResponse(
          'scheduler',
          'scheduler.tasks.pause',
          await tasks.pause(journal.id).withResponse(),
          record,
        );
        const data = await tasks.retrieve(journal.id);
        assert.equal(data.status, 'paused', 'Pause must stop future execution');
        assert.equal(data.name, journal.names[1], 'Task update must persist');
      });
      await read('scheduler', 'scheduler.tasks.executions.list', () =>
        tasks.executions.list(journal.id, { limit: 2 }),
      );
      await read('scheduler', 'scheduler.tasks.sessions.list', () =>
        tasks.sessions.list(journal.id, { limit: 2 }),
      );
      await read('scheduler', 'scheduler.sessionGroups.sessions.list', () =>
        app.scheduler.sessionGroups.sessions.list(journal.id, { limit: 2 }),
      );
    }
  } finally {
    await run('scheduler-delete-readback', async () => {
      // Recovery scans all pages (bounded) so a lost response is not silently left behind.
      const owned = [];
      let ended = false;
      for (let offset = 0; offset < 10_000; offset += 100) {
        const page = await tasks.list({ limit: 100, offset });
        owned.push(...items(page).filter((item) => journal.names.includes(item.name)));
        if (items(page).length < 100) {
          ended = true;
          break;
        }
      }
      assert.ok(ended, 'Task recovery must finish pagination');
      if (journal.id)
        assert.ok(
          owned.some((item) => item.id === journal.id),
          'Owned task must be found',
        );
      for (const task of owned) {
        await tasks.delete(task.id);
        await assert.rejects(tasks.retrieve(task.id), (error) => error instanceof NotFoundError);
      }
      journal.deleted = owned.length;
      journal.status = 'PASS';
    });
  }
}

export async function sessionChecks(context, app, sessionId, originalName) {
  const { read, run, checkResponse } = context;
  await read('sessions', 'native.sessions.retrieve', () => app.native.sessions.retrieve(sessionId));
  for (const resource of [
    'native.sessions.children.list',
    'native.sessions.events.list',
    'native.sessions.output.retrieve',
    'native.sessions.promptQueue.list',
  ])
    await read('sessions', resource, () => method(app, resource)(sessionId));
  await run('session-rename-pin-readback', async (record) => {
    try {
      await checkResponse(
        'sessions',
        'native.sessions.update',
        await app.native.sessions
          .update(sessionId, { name: `${originalName}-renamed` })
          .withResponse(),
        record,
      );
      assert.equal(
        (await app.native.sessions.retrieve(sessionId)).name,
        `${originalName}-renamed`,
        'Rename must persist',
      );
      await checkResponse(
        'sessions',
        'native.sessions.pin',
        await app.native.sessions.pin(sessionId, { pinned: true }).withResponse(),
        record,
      );
      const pinned = await app.native.sessions.pinned.list({ limit: 100 });
      assert.ok(
        items(pinned).some((item) => item.session_id === sessionId),
        'Pinned fixture must appear',
      );
    } finally {
      await app.native.sessions.pin(sessionId, { pinned: false });
      await app.native.sessions.update(sessionId, { name: originalName });
    }
  });
}

export async function driveFixture(context, app) {
  const { run, read, checkResponse, report, persist } = context;
  const path = `/sdk-test-${randomUUID()}`;
  const copyPath = `${path}/copy.txt`;
  const journal = { kind: 'drive-directory', status: 'PENDING', path, uploads: [] };
  report.fixtures.push(journal);
  await persist();
  let directory;
  try {
    directory = await run('drive-create-directory', async (record) => {
      const response = await app.drive.directories
        .update(path, { metadata: { sdk_integration: context.runId } })
        .withResponse();
      journal.id = response.data.file_id;
      await persist();
      const data = await checkResponse('drive', 'drive.directories.update', response, record);
      assert.equal(data.is_directory, true, 'Fixture must be a directory');
      return data;
    });
    if (directory) {
      await read('drive', 'drive.directories.retrieve', () =>
        app.drive.directories.retrieve(path, { limit: 2 }),
      );
      await read('drive', 'drive.directories.head', () => app.drive.directories.head(path));
      await read('drive', 'drive.directories.list', () =>
        app.drive.directories.list({ file_id: journal.id, limit: 2 }),
      );
      const file = await run('drive-upload-nested-file', async () => {
        const bytes = new Blob(['SDK integration bytes\n'], { type: 'text/plain' });
        const pending = {
          key: randomUUID(),
          body: {
            path: `${path}/source.txt`,
            size: bytes.size,
            mime_type: 'text/plain',
            upload_mode: 'single',
          },
          status: 'PENDING',
        };
        journal.uploads.push(pending);
        await persist();
        let result;
        try {
          result = await app.drive.uploadFile(
            { file: bytes, path: pending.body.path },
            { idempotencyKey: pending.key },
          );
          pending.status = 'COMPLETE';
        } catch (error) {
          pending.sessionId = error.uploadSessionId;
          throw error;
        }
        journal.fileId = result.file_id;
        await persist();
        return result;
      });
      if (file) {
        const copy = await read('drive', 'drive.copy', () =>
          app.drive.copy(copyPath, { from_file_id: file.file_id }),
        );
        if (copy) {
          await run('drive-file-rename-readback', async (record) => {
            await checkResponse(
              'drive',
              'drive.files.update',
              await app.drive.files
                .update({
                  query: { file_id: copy.file_id },
                  body: { filename: 'copy-renamed.txt' },
                })
                .withResponse(),
              record,
            );
            const actual = await app.drive.files.retrieve({ file_id: copy.file_id });
            assert.equal(actual.size, file.size, 'Copy must preserve bytes');
            assert.ok(actual.path.endsWith('/copy-renamed.txt'), 'File rename must round trip');
            await app.drive.files.update({
              query: { path: actual.path },
              body: { metadata: { sdk_integration: context.runId } },
            });
            const byPath = await app.drive.files.retrieve({ path: actual.path });
            assert.equal(
              byPath.metadata?.sdk_integration,
              context.runId,
              'Path-mode metadata must round trip',
            );
          });
          await artifactChecks(context, app, copy.file_id);
        }
      }
      await run('drive-cancel-unused-upload', async (record) => {
        const uploadPath = `${path}/cancelled.txt`;
        const key = randomUUID();
        const pending = {
          key,
          body: { path: uploadPath, size: 8, upload_mode: 'single', mime_type: 'text/plain' },
          status: 'PENDING',
        };
        journal.uploads.push(pending);
        await persist();
        let session;
        try {
          const response = await app.drive.directUploads
            .create(pending.body, { idempotencyKey: key })
            .withResponse();
          session = response.data.session_id;
          pending.sessionId = session;
          await persist();
          await checkResponse('drive', 'drive.directUploads.create', response, record);
        } finally {
          if (session) {
            await app.drive.directUploads.delete(session);
            pending.status = 'CANCELLED';
          }
        }
        await assert.rejects(
          app.drive.files.head({ path: uploadPath }),
          (error) => error instanceof NotFoundError,
        );
      });
    }
  } finally {
    await run('drive-delete-directory-readback', async () => {
      const failures = [];
      for (const upload of journal.uploads.filter((entry) => entry.status === 'PENDING')) {
        try {
          // Recover a lost create response with the original key and exact payload.
          const id =
            upload.sessionId ??
            (await app.drive.directUploads.create(upload.body, { idempotencyKey: upload.key }))
              .session_id;
          upload.sessionId = id;
          await persist();
          await app.drive.directUploads.delete(id);
          upload.status = 'CANCELLED';
        } catch (error) {
          failures.push(error);
        }
      }
      // UUID path was recorded before create; all nested resources belong to this run.
      try {
        await app.drive.files.delete({ path, recursive: 'true' });
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
      await assert.rejects(
        app.drive.directories.head(path),
        (error) => error instanceof NotFoundError,
      );
      if (failures.length) throw failures[0];
      journal.status = 'PASS';
    });
  }
}

async function artifactChecks(context, app, fileId) {
  const { read, run, checkResponse } = context;
  const reference = { resource_type: 'BARN_FILE', resource_id: fileId };
  const artifact = await read('drive', 'drive.artifacts.retrieve', () =>
    app.drive.artifacts.retrieve(fileId),
  );
  if (!artifact) return;
  for (const resource of [
    'drive.artifacts.origin.retrieve',
    'drive.artifacts.download.retrieve',
    'drive.artifacts.preview.retrieve',
  ])
    await read('drive', resource, () => method(app, resource)(fileId));
  await read('drive', 'drive.artifacts.accesses.create', () =>
    app.drive.artifacts.accesses.create(reference),
  );
  await read('drive', 'drive.artifacts.accesses.batchGet', () =>
    app.drive.artifacts.accesses.batchGet({ resources: [reference] }),
  );
  await run('artifact-favorite-roundtrip', async (record) => {
    try {
      await checkResponse(
        'drive',
        'drive.artifacts.favorites.update',
        await app.drive.artifacts.favorites
          .update({ ...reference, is_favorited: true })
          .withResponse(),
        record,
      );
      const actual = await app.drive.artifacts.retrieve(fileId);
      assert.equal(actual.is_favorited, true, 'Favorite state must persist');
      await checkResponse(
        'drive',
        'drive.artifacts.favorites.batchGet',
        await app.drive.artifacts.favorites.batchGet({ resources: [reference] }).withResponse(),
        record,
      );
    } finally {
      await app.drive.artifacts.favorites.update({ ...reference, is_favorited: false });
    }
  });
  await run('artifact-rename-readback', async (record) => {
    await checkResponse(
      'drive',
      'drive.artifacts.update',
      await app.drive.artifacts.update(fileId, { name: 'renamed.txt' }).withResponse(),
      record,
    );
    assert.equal(
      (await app.drive.artifacts.retrieve(fileId)).name,
      'renamed.txt',
      'Artifact rename must persist',
    );
  });
  await run('artifact-private-share-roundtrip', async (record) => {
    try {
      const shared = await checkResponse(
        'drive',
        'drive.artifacts.share.update',
        await app.drive.artifacts.share.update(fileId, { visibility: 'PRIVATE' }).withResponse(),
        record,
      );
      assert.equal(shared.visibility, 'PRIVATE', 'Fixture must stay private');
      const actual = await checkResponse(
        'drive',
        'drive.artifacts.share.retrieve',
        await app.drive.artifacts.share.retrieve(fileId).withResponse(),
        record,
      );
      assert.equal(actual.visibility, 'PRIVATE', 'Private visibility must round trip');
    } finally {
      await app.drive.artifacts.share.delete(fileId);
    }
  });
  await read('drive', 'drive.artifacts.thumbnails.batchGet', () =>
    app.drive.artifacts.thumbnails.batchGet({ resources: [reference] }),
  );
  await read('drive', 'drive.artifacts.delete', () => app.drive.artifacts.delete(fileId));
}
