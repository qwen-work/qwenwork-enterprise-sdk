// Explicit generation-only correction for unexported embedded Huma inputs.
// Raw snapshots remain byte-for-byte projections of the pinned contract.
// Evidence: backend 2bdd142e963cf4a5ef2491c71c808de2e423ce55,
// internal/transport/http/openapi/app_connector_authorization.go (Biz), and
// public/app-openapi/api-ai-assets-{get-managed-connection,create-managed-connect-session,
// complete-managed-authorization,cancel-managed-authorization}.md (Console Web).
// Both managed and ordinary endpoints embed the SAME owner DTOs. Do not infer
// future parameters from URL spelling or silently generalize this correction.
export function normalizePublicModel(model, source) {
  if (source === 'managedSessions') {
    // Huma omits unexported compatibilityInput/sessionInput embeddings.
    // Evidence at 5bf6e31932: Session internal/api/claude/operations_spec.go,
    // session.go and the eight public api-claude-*.md pages. Reuse the exact
    // exported create headers and retrieve path DTO, not URL-derived guesses.
    const ops = Object.values(model.paths).flatMap((p) => Object.values(p));
    const create = ops.find((o) => o.operationId === 'appClaudeCreateSession');
    const get = ops.find((o) => o.operationId === 'appClaudeGetSession');
    const headers = create?.parameters?.filter((p) => p.in === 'header') ?? [];
    const path = get?.parameters?.filter((p) => p.in === 'path') ?? [];
    if (headers.length !== 2 || path.length !== 1)
      throw new Error('Missing managed session normalization source');
    for (const id of [
      'ListSessions',
      'GetSession',
      'UpdateSession',
      'DeleteSession',
      'ListEvents',
      'SendEvents',
      'StreamEvents',
    ]) {
      const target = ops.find((o) => o.operationId === 'appClaude' + id);
      if (!target) throw new Error('Missing normalization target: ' + id);
      const additions = [...headers, ...(id === 'ListSessions' ? [] : path)].filter(
        (p) => !target.parameters?.some((t) => t.in === p.in && t.name === p.name),
      );
      if (!additions.length) throw new Error('Normalization is obsolete: ' + target.operationId);
      target.parameters = [...(target.parameters ?? []), ...structuredClone(additions)];
    }
    return model;
  }
  if (source !== 'assets') return model;
  const ops = Object.values(model.paths)
    .flatMap((p) => Object.values(p))
    .filter((o) => o.operationId);
  for (const action of [
    'GetManagedConnectorConnection',
    'CreateManagedConnectorConnectSession',
    'CompleteManagedConnectorAuthorization',
    'CancelManagedConnectorAuthorization',
  ]) {
    const target = ops.find((o) => o.operationId === 'app' + action);
    const original = ops.find((o) => o.operationId === 'app' + action.replace('Managed', ''));
    if (!target || !original) throw new Error('Missing normalization source: ' + action);
    const scope = [
      { in: 'path', name: 'agent_id', required: true, schema: { type: 'string' } },
      {
        in: 'path',
        name: 'agent_version',
        required: true,
        schema: { type: 'integer', format: 'int32', minimum: 1 },
      },
    ];
    // managedConnectorHandler accepts only org dependencies pinned to this Agent
    // version. The ordinary connector routes also accept public connectors.
    const parameters = structuredClone(original.parameters ?? []);
    const origin = parameters.find((p) => p.in === 'path' && p.name === 'origin');
    if (!origin?.schema?.enum?.includes('org'))
      throw new Error('Missing connector origin schema: ' + action);
    origin.schema.enum = ['org'];
    const additions = [...scope, ...parameters].filter(
      (p) => !target.parameters?.some((t) => t.in === p.in && t.name === p.name),
    );
    // Fail when upstream repairs the defect: review/remove this workaround.
    if (!additions.some((p) => p.in === 'path'))
      throw new Error('Normalization is obsolete: ' + target.operationId);
    target.parameters = [...(target.parameters ?? []), ...structuredClone(additions)];
  }
  return model;
}
