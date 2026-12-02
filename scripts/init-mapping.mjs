// One-time bootstrap. The resulting mapping is reviewed and versioned; normal
// generation never guesses public method names from newly introduced endpoints.
import { readFile, writeFile } from 'node:fs/promises';
const selected = JSON.parse(await readFile('openapi/selection.json', 'utf8'));
const camel = (s) => s.replace(/[-_]([a-z])/g, (_, c) => c.toUpperCase());
const overrides = {
  'stream-events': 'sessions.events.stream',
  'get-sandbox-info': 'sessions.sandboxes.retrieve',
  'list-modes': 'sessions.modes.list',
  'polish-voice-input': 'sessions.voiceInput.polish',
  'rename-session': 'sessions.update',
  'cancel-turn': 'sessions.cancel',
  'pin-session': 'sessions.pin',
  'send-prompt': 'sessions.prompts.create',
  'answer-question': 'sessions.questions.respond',
  appGetDriveFile: 'drive.files.retrieve',
  appCreateFeedback: 'feedback.create',
  appUploadFeedbackImages: 'feedback.images.upload',
  'app-get-directories-path': 'drive.directories.retrieve',
  'app-get-artifacts-resource_id': 'drive.artifacts.retrieve',
  'app-get-artifacts': 'drive.artifacts.list',
  'app-get-quota': 'drive.quota.retrieve',
  'app-get-search': 'drive.search.list',
  'app-post-copy-path': 'drive.copy',
  appPreflightManagedAgent: 'aiAssets.agents.preflight',
};
const actions = new Set([
  'activate',
  'disable',
  'archive',
  'cancel',
  'complete',
  'pause',
  'resume',
  'rerun',
  'run-once',
  'preflight',
  'preview',
  'decision',
  'publications',
  'evaluations',
  'inspections',
  'batch-get',
  'batch-create',
]);
const seen = new Set();
const mapping = selected.map((o) => {
  const segments = o.path.replace(/^\/api\/openapi\/(app\/)?v1\//, '').split('/');
  const literal = segments.filter((s) => !s.startsWith('{')).map(camel);
  let method = {
    GET: /(?:List|list-|Pull|pull-)/.test(o.operationId) ? 'list' : 'retrieve',
    POST: 'create',
    PUT: 'update',
    PATCH: 'update',
    DELETE: 'delete',
    HEAD: 'head',
  }[o.method];
  const last = segments.at(-1);
  if (o.method === 'POST' && actions.has(last)) {
    literal.pop();
    method = camel(last);
  }
  if (o.method === 'POST' && last.startsWith('{')) method = 'update';
  if (o.operationId === 'app-get-directories') method = 'list';
  if (o.operationId === 'appPreflightManagedAgent') {
    literal.pop();
    method = 'preflight';
  }
  let resource = overrides[o.operationId] ?? [...literal, method].join('.');
  const plane = o.source === 'admin' ? 'admin' : 'app';
  if (seen.has(plane + ':' + resource)) throw new Error('Naming collision: ' + resource);
  seen.add(plane + ':' + resource);
  return { ...o, plane, resource };
});
await writeFile('openapi/resources.json', JSON.stringify(mapping, null, 2) + '\n', { flag: 'wx' });
console.log('Created explicit mapping for', mapping.length, 'operations');
