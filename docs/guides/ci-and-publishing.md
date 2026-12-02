# GitHub Actions CI/CD 与 npm 发布

仓库：[qwen-work/qwenwork-enterprise-sdk](https://github.com/qwen-work/qwenwork-enterprise-sdk)。发布包为 `qwenwork-enterprise-managed-agent-sdk`，registry 固定为 `https://registry.npmjs.org/`，访问级别 public。

流程编排位于 [ci.yml](../../.github/workflows/ci.yml)、[publish.yml](../../.github/workflows/publish.yml)。测试命令、版本解析、发布校验与 npm 操作位于 [scripts/ci.mjs](../../scripts/ci.mjs)、[release-policy.mjs](../../scripts/release-policy.mjs)、[publish-ci.mjs](../../scripts/publish-ci.mjs)。原 GitLab 流水线已移除。

## 触发与必需检查

| 事件 | 测试 | 测试通过后 |
| --- | --- | --- |
| 任意 PR 打开、重新打开、更新提交 | 完整 CI | `SDK CI` 合并门禁通过 |
| merge queue 的 `merge_group` | 完整 CI | 合并队列可继续 |
| push 到 main（含 PR 合并） | 复用完整 CI | 自动发布 npm `dev` |
| GitHub Release 的 `published` 事件 | 复用完整 CI | 按 Release 发布 beta、rc 或 latest |
| 仅 push Git Tag、创建草稿或编辑 Release | 不触发发布 | 无 |

完整 CI 包含：

- Node 22/24：生成漂移、TypeScript 5.5/5.9、ESM/CJS 构建、全部 mock/单元/契约测试，以及 npm tarball 的独立安装和消费。
- Node 24：Chromium、Firefox、WebKit 浏览器测试。
- Node 24：真实集成环境的完整测试套件，创建独立资源并在 finally 清理；缺少配置、启用用例失败或清理失败都阻断合并及发布。
- 最终 `SDK CI` job 在所有依赖结束后检查结果；失败、取消、跳过或缺失均不算通过。

浏览器 job 使用 Playwright 官方 `v1.65.1-noble` 镜像，复用镜像预装的 Chromium、Firefox、WebKit 和系统库，不在每次 CI 中执行 apt 安装。脚本核对 `SDK_CI_BROWSER_IMAGE_VERSION` 与安装的 Playwright npm 版本一致，再构建、安装 tarball 并运行全部浏览器用例；浏览器缺失或测试失败仍会阻断门禁。升级 Playwright 时，同步更新 workflow 的镜像 tag 和版本环境变量。没有配置镜像版本的本地 `node scripts/ci.mjs browser` 仍会安装所需依赖。[Playwright 容器 CI 指南](https://playwright.dev/docs/ci#via-containers)

公共 PR 使用 `pull_request`，不使用 `pull_request_target` 执行贡献者代码。外部 fork 和 Dependabot PR 默认没有测试密钥，因此真实集成检查会失败；维护者审核代码后，将其导入本仓受信任分支重新提交 PR。不得把“缺少密钥”改成成功或跳过。真实集成在各次运行间串行排队，不自动取消正在执行的清理。手工取消、超时或 runner 故障仍可能需要按报告恢复清理。

## 必须配置的 GitHub 仓库设置

提交 workflow 文件本身不会禁止未通过测试的 PR 合并。仓库管理员可在 **Settings → Rules → Rulesets → New ruleset → Import a ruleset** 导入 [main.json](../../.github/rulesets/main.json)，或手工创建并启用 main 分支规则：

1. Target branch：`main`；Enforcement：`Active`。
2. Require a pull request before merging。
3. Require status checks to pass：添加 GitHub Actions 的 **`SDK CI`** 检查，并要求分支与 main 保持最新。
4. 不设置绕过主体，管理员也遵守；禁止强推和删除 main。

先让 PR workflow 运行一次，以便 UI 可以选择 `SDK CI`。若使用旧式 branch protection，勾选同样的必需检查与 “Do not allow bypassing the above settings”。脚本对 main 发布检查 `GITHUB_REF_PROTECTED=true`，但该值无法替代管理员对具体必需检查的配置。[GitHub 分支保护说明](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)

在 **Settings → Environments** 创建以下环境：

| 环境 | 类别 | 名称 | 值与用途 |
| --- | --- | --- | --- |
| `sdk-integration` | Secret | `QWENWORK_OPENAPI_API_KEY` | 已授权集成测试 API Key |
| `sdk-integration` | Variable | `QWENWORK_BASE_URL` | `https://stable.dev-vpc.qwenwork.cn` |
| `sdk-integration` | Variable | `QWENWORK_TEST_QID` | 已授权测试用户 QID |
| `npmjs` | Secret，可选 | `NPM_TOKEN` | 采用 npm token 认证时配置；使用 trusted publishing 时留空 |

`sdk-integration` 必须允许 PR 的 merge ref、main 与 `release/*` 标签使用，否则真实集成 job 会被环境规则阻止。只对可信贡献者开放本仓分支写权限；如配置环境审批，则需要审批后才能使用测试身份。Secrets 不传给离线测试或浏览器 job，发布 job 不接收集成凭据。

`npmjs` 环境只允许 main 和 `release/*` 标签部署。需要全自动发布时不要设置人工审批。可以设置仅允许维护者创建 `release/*` 标签的 tag ruleset。

本地三个集成配置仍位于 Git 忽略的 `.env.local`，不要把文件上传到仓库、制品或日志。CI 完全不读取本地文件。测试 QID 必须具备授权范围、有效席位与网页模型访问权限；测试不修改现有用户、席位或组织策略。完整范围及清理方式见[集成测试指南](manual-integration-testing.md)。

### 集成环境公网访问检查

2026-12-02 检查到公共 DNS 将 `stable.dev-vpc.qwenwork.cn` 解析到阿里云网关公网 IPv4。直接访问 `/api/openapi/v1/users?page=1&page_size=1` 返回 HTTP 401 与 `openapi_invalid_api_key`。随后 [GitHub 托管 runner 实测](https://github.com/qwen-work/qwenwork-enterprise-sdk/actions/runs/46836813687)完成完整集成套件：210 通过、0 失败、12 个依赖专用夹具的跳过项，资源清理通过；确认该 runner 可从公网完成认证与调用。操作覆盖明细仍包含负向验证及未执行接口，不能将用例通过数视为全部接口已完整覆盖。

发布 workflow 复用 CI 时，必须在 `workflow_call.secrets` 声明必需的 `QWENWORK_OPENAPI_API_KEY`，并由调用 job 按名称显式传递。即使密钥只存于 `sdk-integration` 环境，也不能省略传递；实际值由设置该环境的集成 job 获取。遗漏时会解析为空字符串。[GitHub 复用 workflow 的密钥规则](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)

## npm 认证

推荐在 npm 包设置的 **Trusted publishing** 中添加：

- Organization/user：`qwen-work`
- Repository：`qwenwork-enterprise-sdk`
- Workflow filename：`publish.yml`
- Environment：`npmjs`
- 允许直接 `npm publish`

发布 job 已配置 `id-token: write`，使用 GitHub 托管 runner 和 Node 24（npm 必须 ≥ 11.5.1），关闭 npm 缓存，并提交 provenance。包的 `repository.url` 与实际 GitHub 仓库一致。[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

也可在 `npmjs` 环境配置具备该包发布权限的 granular `NPM_TOKEN`，确保权限、有效期和无人值守 2FA 策略允许发布。首次发布还需要该身份有权创建包名。脚本的临时 npmrc 只保存环境变量引用，结束时删除；不会保存 token 值。

SDK 采用已审批的 Apache-2.0 许可证，`package.json`、lockfile 根包元数据与仓库 `LICENSE` 保持一致。发布包包含许可证全文及 `THIRD_PARTY_NOTICES.md` 中的第三方声明。已发布版本不会因仓库文档或许可证更新而改变；需要发布新版本才能更新 npm 制品和对应版本的元数据。

## 版本规则与 Release 操作

| 触发来源 / Release 名称及 Git Tag | npm version | npm dist-tag |
| --- | --- | --- |
| main push；package.json 为 `0.1.0-dev.0` | `0.1.0-dev.<Unix毫秒时间戳>` | `dev` |
| `release/0.1.0-beta` | `0.1.0-beta` | `beta` |
| `release/0.1.0-beta1` | `0.1.0-beta1` | `beta1` |
| `release/0.1.0-rc` | `0.1.0-rc` | `rc` |
| `release/0.1.0-rc.1` | `0.1.0-rc.1` | `rc.1` |
| `release/0.1.0` | `0.1.0` | `latest` |

`beta1` 不会归一化成 `beta`；npm tag 就是 Release 的完整后缀。支持 beta/rc 的可选数字编号（如 beta1、rc1、beta.1、rc.1）。稳定版不带后缀，不使用 `-latest`。拒绝不规范的版本、前导零、build metadata 和未知通道。

dev 版本取 `package.json` 的 x.y.z 基数；重复时间戳递增避碰。Release 版本完全由 tag 指定，已发布的相同版本明确失败，既不覆盖也不自动递增 patch。需要下一轮 dev 基数时，在 PR 中更新 package/lockfile 的版本。

发布 Release 时：

1. 选择已合入 main 的提交，Git tag 和 Release title 都填写相同的 `release/...` 名称。
2. beta/rc 建议标记为 pre-release；实际 npm tag 始终按名称后缀决定。
3. 点击 **Publish release**。草稿不发布；`published` 同时覆盖正式和预发布 Release，包括从草稿发布。[GitHub Release 事件](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#release)
4. 查看 Actions 的测试和发布结果。只重新编辑 title 或推送 tag 不会发布；失败后可以重跑失败任务。

发布任务下载本次 Node 24 检查通过的 `dist/`，不另行构建。它核对 checkout SHA、远端 ref（含 annotated tag 的 peeled commit）、Release 提交在 main 历史中、包名、目标 registry、版本和 tarball 文件白名单。版本只写入 CI 工作目录，不向 main 回写或新建 Git tag。已过时的 main 任务因远端 HEAD 改变而失败，交由新提交的任务发布，避免 dev 指回旧代码。

所有发布通过同一 concurrency group 排队，`queue: max` 保留待发布任务，不取消正在执行的 npm publish；GitHub 最多允许 100 个等待任务，超过时需重跑被取消的任务。[GitHub concurrency](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency)

## 本地验证与制品

```sh
npm run ci                 # npm ci + 生成 + 两版 TS + build + mock + tarball
node scripts/ci.mjs browser # 安装浏览器依赖并跑三种浏览器
npm run test:integration    # 从 .env.local 加载授权配置，真实集成测试
```

`npm test` 仍按顺序执行 mock 和真实集成，不改本地语义。`npm run test:standalone` 继续检查隔离 checkout。

集成报告保留 7 天；测试成功的 dist 保留 7 天；发布成功的 tarball 与 `publish-result.json` 保留 30 天。发布记录包含版本、npm tag、registry、提交、GitHub run ID/attempt、ref、Release ID 和 tarball integrity。发布测试使用隔离 fixture 替代 git/npm/网络，不会向 npm 实际发包。本地通过不代表 GitHub 仓库规则、Secrets 或 npm 发布已生效，远端结果应单独核验。
