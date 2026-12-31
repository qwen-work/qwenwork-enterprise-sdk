import assert from 'node:assert/strict';

// The runner intentionally validates top-level required fields and primitive types.
// It does not claim recursive JSON Schema/owner-route validation.
export function checkTopLevel(document, schema, data) {
  if (schema?.$ref) schema = document.components.schemas[schema.$ref.split('/').at(-1)];
  if (schema?.type !== 'object') return;
  assert.ok(
    data && typeof data === 'object' && !Array.isArray(data),
    'Response must be a JSON object',
  );
  for (const key of schema.required ?? [])
    assert.ok(key in data, `Missing required response field: ${key}`);
  for (const [key, definition] of Object.entries(schema.properties ?? {})) {
    if (!(key in data) || !definition.type) continue;
    const value = data[key];
    const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    const allowed = [definition.type].flat();
    if (definition.nullable === true) allowed.push('null');
    assert.ok(
      allowed.includes(type) || (allowed.includes('integer') && Number.isInteger(value)),
      `Incorrect response field type: ${key}`,
    );
  }
}

// Runtime evidence is separate from generated contract/mock coverage.
export function operationCoverage(operations, cases) {
  return operations.map((operation) => {
    const evidence = cases.flatMap((entry) =>
      (entry.requests ?? [])
        .filter((request) => request.operation === operation.operationId)
        .map((request) => ({ case: entry.name, result: entry.status, status: request.status })),
    );
    const skipped = cases.find(
      (entry) =>
        entry.name === `${operation.source}.${operation.resource}` && entry.status === 'SKIP',
    );
    const passed = evidence.some(
      (entry) => entry.result === 'PASS' && entry.status >= 200 && entry.status < 400,
    );
    const failed = evidence.some((entry) => entry.result === 'FAIL');
    return {
      source: operation.source,
      resource: operation.resource,
      operationId: operation.operationId,
      method: operation.method,
      path: operation.path,
      status: failed
        ? 'FAIL'
        : passed
          ? 'PASS'
          : evidence.length
            ? 'NEGATIVE_ONLY'
            : skipped
              ? 'SKIP'
              : 'NOT_RUN',
      ...(skipped
        ? { reason: skipped.reason }
        : !evidence.length
          ? { reason: missingReason(operation) }
          : {}),
      evidence,
    };
  });
}

function missingReason({ source, resource }) {
  if (
    source === 'managedSessions' ||
    /^managed(Agent|Session|Environment)/.test(resource) ||
    /^aiAssets\.(agents|environments|agentAuthorizations)\./.test(resource)
  )
    return 'Requires a verified compatible deployment and authorized managed Agent/session fixtures; this SDK run has no live evidence';
  if (source === 'admin') {
    if (
      /^(users|individualQuotaConfigs|quotaPolicies|.*Policies|organization|networkRanges|mail|imChannels|environmentVariables|personalization|connectorAccessPolicy|directorySync|forceLogout|joinRequests|seatRequests|trustedDevice)/.test(
        resource,
      )
    )
      return 'Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated';
    return 'Requires an owned resource, upload/review fixture or configured external provider; see integration guide';
  }
  if (source === 'assets')
    return 'Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed';
  if (source === 'scheduler')
    return 'Requires a completed scheduled execution; this suite only creates a paused future task';
  if (source === 'sessions')
    return 'Requires an interactive question, queued prompt, sandbox or feedback fixture';
  if (source === 'feedback')
    return 'Feedback writes have no cleanup API and notify the service workflow';
  return 'Requires a supported artifact/share/thumbnail fixture; see integration guide';
}
