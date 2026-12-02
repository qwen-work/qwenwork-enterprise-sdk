import { readFile } from 'node:fs/promises';
import { releaseChannel, validateReleaseVersion } from './release-policy.mjs';

const tag = releaseChannel(process.env);
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
validateReleaseVersion(pkg.version, tag);
if ((process.env.npm_config_tag ?? process.env.NPM_CONFIG_TAG) !== tag)
  throw new Error(`This branch must publish with --tag ${tag}; use npm run publish:ci`);
