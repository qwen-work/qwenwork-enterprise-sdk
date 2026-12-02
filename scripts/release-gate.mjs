import { readFile } from 'node:fs/promises';
import { readReleaseContext, validateReleaseVersion } from './release-policy.mjs';

const { tag, version } = await readReleaseContext();
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
validateReleaseVersion(pkg.version, tag);
if (version && pkg.version !== version)
  throw new Error('Package version must exactly match the GitHub Release');
if ((process.env.npm_config_tag ?? process.env.NPM_CONFIG_TAG) !== tag)
  throw new Error(`This event must publish with --tag ${tag}; use npm run publish:ci`);
