import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const value = (name) => args[args.indexOf(name) + 1];
if (!args.includes('--source') || !args.includes('--commit'))
  throw new Error('Usage: npm run sync-openapi -- --source CHECKOUT --commit FULL_SHA');
const source = resolve(value('--source'));
const commit = value('--commit');
if (!/^[a-f0-9]{40}$/.test(commit))
  throw new Error('An immutable 40-character source commit is required');
const git = (...a) =>
  execFileSync('git', ['-C', source, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const sha = (s) => createHash('sha256').update(s).digest('hex');
const show = (p) => git('show', `${commit}:${p}`);
const methods = ['get', 'head', 'post', 'put', 'patch', 'delete', 'options'];
const sources = [
  ['admin', 'contracts/openapi/qwenwork-openapi-v1.json', 307],
  ['sessions', 'packages/qwenwork-session-mgmt/session-app-openapi.json', 25],
  ['scheduler', 'packages/qwenwork-session-mgmt/session-openapi.json', 15],
  ['assets', 'contracts/openapi/qwenwork-biz-service.json', 49],
  ['drive', 'contracts/openapi/qwenwork-barn-app.json', 60],
  ['feedback', 'contracts/openapi/qwenwork-client-platform-service.json', 3],
  ['managedSessions', 'packages/qwenwork-session-mgmt/session-claude-openapi.json', 21],
];
const omitted = ['api-chat-ws.md', 'api-notify-ws.md', 'api-stream-voice-input.md'];
// Only the reviewed whitelist defines public scope, never the upstream route set.
const selectionPath = 'openapi/selection.json';
const selection = JSON.parse(await readFile(resolve(root, selectionPath), 'utf8'));
const key = (o) => `${o.source}:${o.method}:${o.path}:${o.operationId}`;
if (selection.length !== 480 || new Set(selection.map(key)).size !== 480)
  throw new Error('Expected 480 unique reviewed operations');

function project(input, id) {
  const paths = {};
  const operations = [];
  for (const [path, item] of Object.entries(input.paths)) {
    for (const method of methods) {
      const op = item[method];
      if (
        !op ||
        !selection.some(
          (s) =>
            s.source === id &&
            s.method === method.toUpperCase() &&
            s.path === path &&
            s.operationId === op.operationId,
        )
      )
        continue;
      if (!op.operationId) throw new Error(`Missing operationId: ${method} ${path}`);
      paths[path] ??= Object.fromEntries(
        Object.entries(item).filter(([k]) => !methods.includes(k)),
      );
      paths[path][method] = op;
      operations.push({
        source: id,
        operationId: op.operationId,
        method: method.toUpperCase(),
        path,
      });
    }
  }
  const components = {};
  const visited = new Set();
  const scan = (value) => {
    if (!value || typeof value !== 'object') return;
    if (value.$ref) {
      if (!value.$ref.startsWith('#/components/'))
        throw new Error(`External/unsupported reference: ${value.$ref}`);
      if (!visited.has(value.$ref)) {
        visited.add(value.$ref);
        const [, , category, encoded] = value.$ref.split('/');
        const name = encoded.replace(/~1/g, '/').replace(/~0/g, '~');
        const target = input.components?.[category]?.[name];
        if (!target) throw new Error(`Unresolved reference: ${value.$ref}`);
        (components[category] ??= {})[name] = target;
        scan(target);
      }
    }
    for (const child of Object.values(value)) scan(child);
  };
  scan(paths);
  const securities = new Set();
  for (const item of Object.values(paths))
    for (const method of methods)
      for (const sec of item[method]?.security ?? input.security ?? [])
        for (const name of Object.keys(sec)) securities.add(name);
  for (const name of securities) {
    const scheme = input.components?.securitySchemes?.[name];
    if (!scheme) throw new Error(`Missing security scheme ${name}`);
    (components.securitySchemes ??= {})[name] = scheme;
  }
  return {
    snapshot: {
      openapi: input.openapi,
      info: { title: `QwenWork SDK ${id}`, version: input.info.version },
      ...(input.security ? { security: input.security } : {}),
      paths,
      components,
    },
    operations,
  };
}

const manifest = {
  sourceRepository: 'https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise',
  sourceCommit: commit,
  projectionVersion: 2,
  inputs: [],
  excludedWebSockets: omitted,
};
const outputs = [];
const selected = [];
for (const [id, path, expected] of sources) {
  const raw = show(path);
  const { snapshot, operations } = project(JSON.parse(raw), id);
  if (operations.length !== expected)
    throw new Error(`${id}: expected ${expected} operations; found ${operations.length}`);
  const json = JSON.stringify(snapshot, null, 2) + '\n';
  const snapshotPath = `openapi/${id}.json`;
  outputs.push([snapshotPath, json]);
  selected.push(...operations);
  manifest.inputs.push({
    id,
    path,
    sourceSha256: sha(raw),
    snapshot: snapshotPath,
    snapshotSha256: sha(json),
    operations: expected,
  });
}
if (new Set(selected.map((o) => o.method + ' ' + o.path)).size !== 480)
  throw new Error('Duplicate or missing public operations');
if (selection.some((s) => !selected.some((o) => key(s) === key(o))))
  throw new Error('A reviewed operation is missing from the source contract');
outputs.push(['openapi/manifest.json', JSON.stringify(manifest, null, 2) + '\n']);
for (const [path, text] of outputs) {
  const file = resolve(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file + '.tmp', text);
  await rename(file + '.tmp', file);
}
console.log('Synchronized 307 Admin and 173 APP operations from', commit);
