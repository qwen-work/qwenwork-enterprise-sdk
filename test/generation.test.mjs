import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, cp, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
test('generation rejects changed coverage, snapshot tampering and external references', async () => {
  const base = resolve('.cache/agent-build/tasks/sdk/generation-negative');
  await mkdir(base, { recursive: true });
  for (const scenario of ['selection', 'hash', 'reference']) {
    const dir = await mkdtemp(join(base, scenario + '-'));
    await cp('openapi', join(dir, 'openapi'), { recursive: true });
    if (scenario === 'selection') {
      const path = join(dir, 'openapi/selection.json');
      const rows = JSON.parse(await readFile(path, 'utf8'));
      rows.pop();
      await writeFile(path, JSON.stringify(rows));
    } else {
      const path = join(dir, 'openapi/admin.json');
      const schema = JSON.parse(await readFile(path, 'utf8'));
      schema.components.schemas.Unsafe = {
        $ref: 'https://must-never-fetch.example.test/schema.json',
      };
      const raw = JSON.stringify(schema);
      await writeFile(path, raw);
      if (scenario === 'reference') {
        const manifestPath = join(dir, 'openapi/manifest.json'),
          manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
        manifest.inputs.find((i) => i.id === 'admin').snapshotSha256 = createHash('sha256')
          .update(raw)
          .digest('hex');
        await writeFile(manifestPath, JSON.stringify(manifest));
      }
    }
    assert.throws(
      () =>
        execFileSync(process.execPath, [resolve('scripts/generate.mjs')], {
          cwd: dir,
          stdio: 'pipe',
        }),
      (error) => {
        assert.equal(error.status, 1);
        assert.match(
          String(error.stderr),
          scenario === 'selection'
            ? /coverage mismatch/
            : scenario === 'hash'
              ? /Snapshot hash mismatch/
              : /External schema reference is forbidden/,
        );
        return true;
      },
    );
  }
});
