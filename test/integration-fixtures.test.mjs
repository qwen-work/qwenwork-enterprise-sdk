import test from 'node:test';
import assert from 'node:assert/strict';
import { adminFixtures } from '../scripts/integration-scenarios.mjs';

test('lost create responses recover only this run fixtures, preserving unrelated resources', async () => {
  const report = { fixtures: [] };
  const cases = [];
  let deleted = 0;
  const client = {};
  for (const resource of [
    'userGroups',
    'skillCategories',
    'connectorCategories',
    'expertSuiteCategories',
  ]) {
    const idKey = resource.endsWith('Categories') ? 'category_id' : 'id';
    let owned;
    const unrelated = { [idKey]: 'existing', name: 'existing-team' };
    client[resource] = {
      create: (body) => ({
        withResponse: async () => {
          owned = { ...body, [idKey]: resource };
          throw new Error('lost acknowledgement after commit');
        },
      }),
      list: async () => ({ items: [unrelated, ...(owned ? [owned] : [])] }),
      delete: async (id) => {
        assert.equal(id, resource);
        deleted++;
        owned = undefined;
      },
    };
  }
  await adminFixtures(
    {
      report,
      persist: async () => {},
      run: async (name, callback, options = {}) => {
        if (options.skip) return;
        try {
          return await callback({});
        } catch {
          cases.push(name);
        }
      },
      checkResponse: () => assert.fail('No acknowledged create should reach validation'),
    },
    client,
  );
  assert.equal(deleted, 4);
  assert.equal(cases.length, 4, 'Original create failures remain failures');
  assert.ok(report.fixtures.every((fixture) => fixture.status === 'PASS' && fixture.deleted === 1));
});

test('cleanup failures remain pending instead of being reported as a clean run', async () => {
  const report = { fixtures: [] };
  const failed = [];
  const client = Object.fromEntries(
    ['userGroups', 'skillCategories', 'connectorCategories', 'expertSuiteCategories'].map(
      (resource) => [
        resource,
        {
          create: () => ({
            withResponse: async () => {
              throw new Error('create unavailable');
            },
          }),
          list: async () => {
            throw new Error('cleanup unavailable');
          },
        },
      ],
    ),
  );
  await adminFixtures(
    {
      report,
      persist: async () => {},
      run: async (name, callback, options = {}) => {
        if (options.skip) return;
        try {
          return await callback({});
        } catch {
          failed.push(name);
        }
      },
    },
    client,
  );
  assert.equal(failed.filter((name) => name.endsWith('-delete-readback')).length, 4);
  assert.ok(report.fixtures.every((fixture) => fixture.status === 'PENDING'));
});
