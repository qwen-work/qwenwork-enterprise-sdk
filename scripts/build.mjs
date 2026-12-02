import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
for (const [folder, module, resolution] of [
  ['esm', 'NodeNext', 'NodeNext'],
  ['cjs', 'CommonJS', 'Node'],
]) {
  execFileSync(
    process.execPath,
    [
      'node_modules/typescript/bin/tsc',
      '--module',
      module,
      '--moduleResolution',
      resolution,
      '--outDir',
      `dist/${folder}`,
    ],
    { stdio: 'inherit' },
  );
  await mkdir(`dist/${folder}`, { recursive: true });
  await writeFile(
    `dist/${folder}/package.json`,
    JSON.stringify({ type: folder === 'esm' ? 'module' : 'commonjs' }) + '\n',
  );
}
