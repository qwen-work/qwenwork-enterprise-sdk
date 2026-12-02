# Contributing to qwenwork-enterprise-sdk

For installing and using the SDK, start with [README.md](README.md) or [README.zh-CN.md](README.zh-CN.md).

The npm package is `qwenwork-enterprise-managed-agent-sdk`; the GitHub repository remains `qwen-work/qwenwork-enterprise-sdk`.

## Local development

Use Node.js 22.18+ (CI tests Node 22 and 24) and install the locked dependencies:

```sh
npm ci
npm run check
```

`check` verifies generated files, checks types, builds ESM/CJS output, and runs mock tests without connecting to a real enterprise environment. Other useful checks:

```sh
npm run typecheck:current  # TypeScript 5.9 compatibility
npm run test:package       # npm tarball and consumer imports
npm run test:standalone    # isolated offline rebuild
npm run format:check
PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/ms-playwright" npx playwright install chromium firefox webkit
npm run test:browser
```

To try a local package in another project, run `npm run build` and `npm pack`, then install the resulting `.tgz` in that project.

## API generation and documentation

Generation uses pinned local OpenAPI snapshots and `@hey-api/openapi-ts` 0.99.0. Ordinary builds do not fetch schemas or require a backend checkout. To update the contract explicitly:

```sh
npm run sync-openapi -- --source /path/to/backend-checkout --commit FULL_COMMIT_SHA
npm run generate
npm run check
```

Review the snapshot [manifest](openapi/manifest.json), [selection](openapi/selection.json), and [resource map](openapi/resources.json). Upstream parameter corrections are documented in [normalize-openapi.mjs](scripts/normalize-openapi.mjs). Edit the generator rather than generated files.

Keep the English and Chinese READMEs aligned and focused on SDK consumers. Maintain examples and guides alongside API changes; `npm run typecheck` includes the TypeScript examples. Detailed design and previous validation evidence are retained in the [specification](docs/specs/2026-11-16-typescript-sdk-spec.md), [implementation plan](docs/plans/2026-11-16-typescript-sdk-plan.md), and [reports](docs/reports).

## Real integration tests

Use an authorized test environment and identity. If `.env.local` does not already exist, copy [`.env.example`](.env.example) to it and supply `QWENWORK_BASE_URL`, `QWENWORK_OPENAPI_API_KEY`, and `QWENWORK_TEST_QID`. The local file is ignored by Git and excluded from npm packages. Never commit credentials.

```sh
npm run build
npm run test:integration
# Or run mock tests followed by integration tests:
npm test
```

Configuration precedence is CLI arguments, existing environment variables, then `.env.local`. CI ignores local environment files and requires injected configuration. Missing required configuration or enabled-test failures cause a nonzero exit. Arguments after `npm test --` are forwarded only to integration tests.

The runner creates and cleans isolated fixtures and records failures, skipped operations, and pending cleanup. Do not change existing users, seats, or organization policy to manufacture test fixtures. See the [integration guide](docs/guides/manual-integration-testing.md) for smoke tests, managed Agent scenarios, fixture requirements, and coverage interpretation.

## Pull requests and releases

Every PR must pass the required `SDK CI` check before merging to main. It covers Node 22/24, TypeScript 5.5/5.9, generated-file consistency, mock tests, package consumers, Chromium/Firefox/WebKit, and real integration tests. External fork PRs do not receive integration secrets; after reviewing the code, maintainers can import it into a trusted repository branch for the full checks.

After the checks pass, main pushes publish `x.y.z-dev.<Unix milliseconds>` to npm `dev`, using the `x.y.z` portion of `package.json.version`. A published GitHub Release uses the version from its tag, independently of `package.json.version`. Its title must equal its tag:

| Release title and Git tag | npm version   | npm tag  |
| ------------------------- | ------------- | -------- |
| `release/0.1.0-beta1`     | `0.1.0-beta1` | `beta1`  |
| `release/0.1.0-rc`        | `0.1.0-rc`    | `rc`     |
| `release/0.1.0`           | `0.1.0`       | `latest` |

Version changes occur only in the CI working directory. Publishing does not update the repository's version or overwrite existing npm versions. Update both `package.json` and `package-lock.json` in a PR when changing the base version for future development builds.

Workflow YAML only orchestrates steps; keep testing, versioning, validation, and publication logic in `scripts/`. `prepublishOnly` rejects local publication; CI publishes through `npm run publish:ci`. See the [CI and publishing guide](docs/guides/ci-and-publishing.md) for repository rules, environments, credentials, and release recovery.

## License and third-party code

The SDK is licensed under [Apache-2.0](LICENSE). Keep the root license metadata in `package.json` and `package-lock.json` consistent and include the license in the npm package. Preserve the [Hey API MIT notice](THIRD_PARTY_NOTICES.md) for generated runtime code.
