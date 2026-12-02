import test from 'node:test';
import assert from 'node:assert/strict';
import { operationCoverage, checkTopLevel } from '../scripts/integration-coverage.mjs';

test('response checks accept declared nullable forms while rejecting absent or wrong fields', () => {
  const schema = {
    type: 'object',
    required: ['cursor', 'count'],
    properties: {
      cursor: { type: 'string', nullable: true },
      count: { type: ['integer', 'null'] },
    },
  };
  checkTopLevel({}, schema, { cursor: null, count: null });
  checkTopLevel({}, schema, { cursor: 'next', count: 2 });
  assert.throws(() => checkTopLevel({}, schema, { cursor: null }), /Missing required/);
  assert.throws(() => checkTopLevel({}, schema, { cursor: 1, count: 2 }), /Incorrect response/);
  assert.throws(
    () => checkTopLevel({}, schema, { cursor: 'next', count: 0.5 }),
    /Incorrect response/,
  );
  assert.throws(
    () =>
      checkTopLevel(
        {},
        { type: 'object', properties: { value: { type: 'string' } } },
        { value: null },
      ),
    /Incorrect response/,
  );
});

test('integration evidence separates successful, failed, negative-only, skipped and unexecuted operations', () => {
  const operations = ['ok', 'failed', 'negative', 'skipped', 'missing'].map((operationId) => ({
    source: 'admin',
    resource: operationId,
    operationId,
  }));
  const request = (operation, status) => ({ operation, status });
  const evidence = [
    { name: 'read', status: 'PASS', requests: [request('ok', 200)] },
    { name: 'negative', status: 'PASS', requests: [request('ok', 401), request('negative', 404)] },
    { name: 'schema-mismatch', status: 'FAIL', requests: [request('failed', 200)] },
    { name: 'admin.skipped', status: 'SKIP', reason: 'not deployed', requests: [] },
  ];
  assert.deepEqual(
    operationCoverage(operations, evidence).map((row) => row.status),
    ['PASS', 'FAIL', 'NEGATIVE_ONLY', 'SKIP', 'NOT_RUN'],
  );
  const rows = operationCoverage(operations, [
    ...evidence,
    { name: 'later-failure', status: 'FAIL', requests: [request('ok', 500)] },
  ]);
  assert.equal(rows[0].status, 'FAIL', 'A later failure cannot be hidden by an earlier success');
  assert.equal(rows[3].reason, 'not deployed');
  assert.ok(rows[4].reason);
});
