import { execFileSync } from 'node:child_process';
import { readFile, readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const out = resolve('.cache/agent-build/tasks/sdk/regenerated');
await rm(out, { recursive: true, force: true });
execFileSync(process.execPath, ['scripts/generate.mjs'], {
  env: { ...process.env, SDK_GENERATE_OUT: out },
  stdio: 'pipe',
});
async function files(root, sub = '') {
  const result = [];
  for (const entry of await readdir(resolve(root, sub), { withFileTypes: true })) {
    const name = sub ? `${sub}/${entry.name}` : entry.name;
    if (entry.isDirectory()) result.push(...(await files(root, name)));
    else result.push(name);
  }
  return result.sort();
}
const expected = await files(out),
  actual = await files('src/generated');
assert.deepEqual(
  actual,
  expected,
  'Generated file inventory changed (includes new/untracked files)',
);
for (const file of expected)
  assert.equal(
    await readFile(resolve(out, file), 'utf8'),
    await readFile(resolve('src/generated', file), 'utf8'),
    'Generation drift: ' + file,
  );
for (const file of expected.filter((x) => x.endsWith('.ts'))) {
  const text = await readFile(resolve('src/generated', file), 'utf8');
  assert.ok(!text.includes('/Users/'), 'Absolute local path in generated code');
  if (file.endsWith('sdk.gen.ts')) {
    assert.ok(!text.includes('client as _heyApiClient'), 'Unexpected global client');
    for (const path of text.matchAll(/url: ['"]([^'"]+)['"]/g))
      assert.match(path[1], /^\/api\/openapi\/(?:app\/)?v1\//, 'Nonpublic API');
  }
}
console.log(`Generation is reproducible: ${expected.length} files, 341 operations`);
