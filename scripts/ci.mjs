import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mode = process.argv[2];
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' });
const npm = (script) => run('npm', ['run', script]);

if (mode === 'required') {
  const results = JSON.parse(process.env.SDK_CI_RESULTS ?? '{}');
  for (const name of ['checks', 'browser', 'integration']) {
    if (results[name]?.result !== 'success')
      throw new Error(
        `Required SDK job ${name} did not succeed: ${results[name]?.result ?? 'missing'}`,
      );
  }
  console.log('All required SDK checks passed');
} else if (['check', 'browser', 'integration'].includes(mode)) {
  // CI never falls back to a developer's .env.local, including local CI rehearsals.
  process.env.CI = 'true';
  if (mode === 'integration') {
    for (const name of ['QWENWORK_BASE_URL', 'QWENWORK_TEST_QID', 'QWENWORK_OPENAPI_API_KEY'])
      if (!process.env[name]?.trim())
        throw new Error(
          `Configure ${name} in GitHub's sdk-integration environment; fork PRs need a trusted branch`,
        );
  }
  run('npm', ['ci', '--no-audit', '--no-fund']);
  if (mode === 'check') {
    for (const script of ['check', 'typecheck:current', 'test:package']) npm(script);
  } else if (mode === 'browser') {
    process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve('.cache/ms-playwright');
    const imageVersion = process.env.SDK_CI_BROWSER_IMAGE_VERSION;
    if (imageVersion) {
      const { version } = JSON.parse(readFileSync('node_modules/playwright/package.json', 'utf8'));
      if (imageVersion !== version)
        throw new Error(
          `Playwright image ${imageVersion} does not match installed package ${version}`,
        );
      console.log(`Using preinstalled Playwright ${version} browsers and system dependencies`);
    }
    npm('build');
    npm('test:package');
    if (!imageVersion)
      run(process.execPath, [
        'node_modules/playwright/cli.js',
        'install',
        '--with-deps',
        'chromium',
        'firefox',
        'webkit',
      ]);
    npm('test:browser');
  } else {
    npm('build');
    npm('test:integration');
  }
} else {
  throw new Error('Usage: node scripts/ci.mjs <check|browser|integration|required>');
}
