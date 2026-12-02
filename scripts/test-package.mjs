import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
const task = resolve('.cache/agent-build/tasks/sdk/package');
await mkdir(task, { recursive: true });
const packed = JSON.parse(
  execFileSync('npm', ['pack', '--json', '--pack-destination', task], { encoding: 'utf8' }),
)[0];
assert.equal(packed.name, 'qwenwork-enterprise-managed-agent-sdk');
const manifest = JSON.parse(await readFile('package.json', 'utf8'));
assert.equal(
  manifest.repository.url,
  'git+https://github.com/qwen-work/qwenwork-enterprise-sdk.git',
);
for (const file of packed.files) {
  assert.ok(
    /^(dist\/|README(?:\.zh-CN)?\.md$|LICENSE$|THIRD_PARTY_NOTICES\.md$|package\.json$)/.test(
      file.path,
    ),
    'Unexpected packed file: ' + file.path,
  );
  assert.ok(!file.path.includes('.cache') && !file.path.includes('node_modules'));
}
const tarball = join(task, packed.filename),
  consumer = await mkdtemp(join(task, 'consumer-'));
await writeFile(
  join(consumer, 'package.json'),
  JSON.stringify({ private: true, type: 'module' }) + '\n',
);
execFileSync(
  'npm',
  [
    'install',
    tarball,
    '--offline',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--package-lock=false',
  ],
  { cwd: consumer, stdio: 'pipe' },
);
const body = `
const assert = await import('node:assert/strict');
const { QwenWorkApp, APIError } = await import('qwenwork-enterprise-managed-agent-sdk/app');
const { QwenWorkAdmin } = await import('qwenwork-enterprise-managed-agent-sdk/admin');
const { APIError: RootError } = await import('qwenwork-enterprise-managed-agent-sdk');
assert.equal(APIError,RootError);
let calls=0;
const app=new QwenWorkApp({baseURL:'https://mock.test',accessToken:'member',fetch:async(url)=>{calls++;return Response.json(new URL(url).pathname.includes('/managed-agent/')?{data:[],has_more:false,next_page:null}:{items:[],has_more:false,next_cursor:0});}});
assert.deepEqual((await app.native.sessions.list()).items,[]);assert.equal(calls,1);
assert.deepEqual((await app.sessions.list()).data,[]);assert.equal(calls,2);
assert.deepEqual((await app.agents.list()).data,[]);assert.equal(calls,3);
assert.equal('managedAgents' in app,false);
assert.equal('managedSessions' in app,false);
assert.equal(typeof new QwenWorkAdmin({baseURL:'https://mock.test',apiKey:'key'}).users.list,'function');
assert.throws(()=>require('qwenwork-enterprise-managed-agent-sdk/core/transport'),/not defined|not exported/);
`;
// ESM and CJS run in separate processes, as normal consumer entry points do.
await writeFile(join(consumer, 'esm.mjs'), body);
await writeFile(
  join(consumer, 'cjs.cjs'),
  `(async()=>{${body.replaceAll("await import('qwenwork-enterprise-managed-agent-sdk/app')", "require('qwenwork-enterprise-managed-agent-sdk/app')").replaceAll("await import('qwenwork-enterprise-managed-agent-sdk/admin')", "require('qwenwork-enterprise-managed-agent-sdk/admin')").replaceAll("await import('qwenwork-enterprise-managed-agent-sdk')", "require('qwenwork-enterprise-managed-agent-sdk')")}})().catch(e=>{console.error(e);process.exitCode=1;});`,
);
for (const file of ['esm.mjs', 'cjs.cjs'])
  execFileSync(process.execPath, [file], { cwd: consumer, stdio: 'inherit' });
const source = `import { QwenWorkApp, type AgentsListParams, type AgentsListResponse, type AgentsRetrieveParams, type AgentsRetrieveResponse } from 'qwenwork-enterprise-managed-agent-sdk/app';
import { QwenWorkAdmin } from 'qwenwork-enterprise-managed-agent-sdk/admin';
const app = new QwenWorkApp({baseURL:'https://mock.test',accessToken:'member'});
const admin = new QwenWorkAdmin({baseURL:'https://mock.test',apiKey:'key'});
const agentListParams: AgentsListParams = {limit:20};
const agentPage: PromiseLike<AgentsListResponse> = app.agents.list(agentListParams);
const agentRetrieveParams: AgentsRetrieveParams = {version:1};
const agentDetails: PromiseLike<AgentsRetrieveResponse> = app.agents.retrieve('agent_a',agentRetrieveParams);
// @ts-expect-error the former App Agent resource is no longer public
app.managedAgents.list();
// @ts-expect-error App Agent types now use the Agents prefix
type PreviousAgentsListParams = import('qwenwork-enterprise-managed-agent-sdk/app').ManagedAgentsListParams;
app.native.sessions.create({initial_prompt:{text:'hello'},agent_id:'agent_a'});
app.sessions.create({agent:{type:'agent',id:'agent_a',version:1}});
app.sessions.events.send('session',{events:[{type:'user.interrupt'}]});
app.sessions.events.stream('session',{}, {lastEventId:'opaque_checkpoint'});
// @ts-expect-error native input is not accepted by the Managed Agents protocol
app.sessions.create({initial_prompt:{text:'hello'}});
// @ts-expect-error the former managedSessions resource is no longer public
app.managedSessions.list();
app.drive.uploadFile({file:new Blob(['a']),path:'a'},{idempotencyKey:'stable-key'});
admin.users.list({page:1,page_size:10});
// @ts-expect-error unsupported credentials
new QwenWorkApp({baseURL:'https://mock.test',apiKey:'key'});
// @ts-expect-error required idempotency key
app.drive.directUploads.create({path:'a',size:1});
`;
for (const ext of ['mts', 'cts']) {
  await writeFile(join(consumer, `consumer.${ext}`), source);
  for (const compiler of ['typescript', 'typescript-current'])
    execFileSync(
      process.execPath,
      [
        resolve(`node_modules/${compiler}/bin/tsc`),
        `consumer.${ext}`,
        '--noEmit',
        '--strict',
        '--target',
        'ES2022',
        '--module',
        'NodeNext',
        '--moduleResolution',
        'NodeNext',
        '--lib',
        'ES2022,DOM,DOM.Iterable',
      ],
      { cwd: consumer, stdio: 'inherit' },
    );
}
await writeFile(
  resolve('.cache/agent-build/tasks/sdk/package-result.json'),
  JSON.stringify(
    {
      node: process.version,
      tarball,
      consumer,
      files: packed.files.length,
      size: packed.size,
      shasum: packed.shasum,
    },
    null,
    2,
  ) + '\n',
);
console.log(
  `Package consumers passed: ${process.version}, ESM/CJS, TypeScript 5.5.4/5.9.3; ${packed.filename}`,
);
