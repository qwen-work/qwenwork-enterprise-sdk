import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const task = resolve('.cache/agent-build/tasks/sdk/standalone');
await mkdir(task, { recursive: true });
const checkout = await mkdtemp(join(task, 'checkout-'));
for (const name of [
  'package.json',
  '.prettierrc.json',
  '.gitlab-ci.yml',
  'package-lock.json',
  'tsconfig.json',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'README.md',
  'README.zh-CN.md',
  'openapi',
  'scripts',
  'src',
  'test',
  'examples',
])
  await cp(name, join(checkout, name), { recursive: true });
// Use the existing npm cache, not node_modules or the backend checkout.
const env = { ...process.env, npm_config_cache: resolve('.cache/npm') };
execFileSync('npm', ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'], {
  cwd: checkout,
  env,
  stdio: 'pipe',
});
for (const command of ['check', 'typecheck:current', 'test:package'])
  execFileSync('npm', ['run', command], {
    cwd: checkout,
    env,
    stdio: 'pipe',
    maxBuffer: 10 * 1024 * 1024,
  });
await writeFile(
  resolve('.cache/agent-build/tasks/sdk/standalone-result.json'),
  JSON.stringify(
    {
      node: process.version,
      checkout,
      checks: ['npm ci --offline', 'check', 'typecheck:current', 'test:package'],
      status: 'PASS',
    },
    null,
    2,
  ) + '\n',
);
console.log(
  'Standalone SDK checkout: offline install, generation, compilation, tests and tarball consumption PASS',
);
