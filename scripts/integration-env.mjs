import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

// Only integration settings enter this process. Never import CI flags or npm credentials.
const keys = ['QWENWORK_BASE_URL', 'QWENWORK_OPENAPI_API_KEY', 'QWENWORK_TEST_QID'];

export async function loadIntegrationEnv(root, environment = process.env) {
  if (environment.CI || environment.GITLAB_CI) return;
  let values;
  try {
    values = parseEnv(await readFile(resolve(root, '.env.local'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    // Do not include file contents or parser error details in test output.
    throw new Error('Unable to read or parse .env.local for integration tests');
  }
  for (const key of keys)
    if (environment[key] === undefined && values[key] !== undefined) environment[key] = values[key];
}
