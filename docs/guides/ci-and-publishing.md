# CI 与 npm 发布

发布包为 `qwenwork-enterprise-sdk`，registry 为 `https://registry.npmjs.org/`，访问级别为 public。配置入口是 [GitLab CI](../../.gitlab-ci.yml) 和 [publish-ci.mjs](../../scripts/publish-ci.mjs)。本次按用户要求把真实集成测试纳入 CI，替代此前仅手动执行的策略。

## 触发与测试

| 事件 | 安装、构建后的测试 | 测试成功后 |
| --- | --- | --- |
| push `develop` | `npm test`：mock → integration | 发布 `qwenwork-enterprise-sdk@dev` |
| push `main` | `npm test`：mock → integration | 发布 `qwenwork-enterprise-sdk@latest` |
| push 其他分支，无打开的 MR | `npm run test:integration` | 不发布 |
| CR / GitLab MR（任意目标分支） | `npm run test:integration` | 不发布 |
| 其他分支已有打开的 MR | 仅运行 MR 流水线，避免重复 push 测试 | 不发布 |

`develop`/`main` 的 push 不因存在 MR 而省略。Tag、定时、API 和手动 web 触发不创建流水线。`workflow` 与 job `rules` 均按首次匹配处理，分支/MR 去重使用 `CI_OPEN_MERGE_REQUESTS`。[GitLab workflow 规则](https://docs.gitlab.com/ci/yaml/workflow/)

Runner 使用 `node:24-bookworm`，需要访问 GitLab、npmjs.org 和集成环境。每个测试 job 先 `npm ci`、`npm run build`；`publish` 通过 `needs` 依赖成功的 `test`，直接使用其 `dist/` 制品。Node 22、浏览器、tarball 消费和完整本地检查仍保留各自 npm script，不追加到其他分支/MR 的测试范围。两个测试 job 设置 `interruptible: false`，避免新 push 自动取消正在创建资源的测试而跳过 finally；手工取消、超时或 Runner 故障仍按报告恢复清理。

CI 默认执行扩展集成套件：管理/App 查询、部门幂等、空用户组/分类 CRUD、暂停的未来调度任务、文件/产物与普通会话/SSE。每轮会创建独立测试数据并在 finally 清理；会话会消耗模型额度，Token/审计和删除历史可能保留。必需配置测试 QID；现有用户权限和组织配置不修改。详细范围、skip、339 项覆盖清单和恢复清理见[集成指南](manual-integration-testing.md)。缺配置、网络失败、已启用用例失败或清理未完成均阻断发布。

mock 与集成用例都使用 Node.js 内置 `node:test`。因 API 尚未上线，以下 4 个目录用例暂用原生 `{ skip: 原因 }` 跳过，不发请求，报告分别记为 `SKIP`：

| 暂时跳过的用例 | 恢复条件 |
| --- | --- |
| `admin.managedAgents.list` | Admin 托管 Agent API 上线 |
| `admin.managedEnvironments.list` | Admin 托管 Environment API 上线 |
| `assets.aiAssets.agents.list` | App 托管 Agent API 上线 |
| `assets.aiAssets.environments.list` | App 托管 Environment API 上线 |

恢复时按 `scripts/test-integration.mjs` 中的 `todo://` 注释删除对应 `skip` 选项，并补充真实验收证据。没有额外环境开关，也不按响应码自动跳过其他失败。缺少实际快照/安装/投稿等详情夹具的场景也明确 skip 原因。SKIP 不计为 PASS、不阻断本次 CI 发布；完整功能验收仍保留这些缺口。Node 原生 skip 的回调不执行，参见 [Node.js 测试文档](https://github.com/nodejs/node/blob/v22.22.0/doc/api/test.md#skipping-tests)。

## CI 环境变量与密钥清单

当前需要手工配置 **两个密钥与一个测试用户标识**：`QWENWORK_OPENAPI_API_KEY`、`NPM_TOKEN`、`QWENWORK_TEST_QID`。`QWENWORK_BASE_URL` 已在 CI 配置中给出默认值，仅切换授权测试环境时覆盖。配置位置为 SDK 项目的 **Settings → CI/CD → Variables → Add variable**；密钥值不写入仓库、命令参数或报告。

本地测试从 SDK 根目录 `.env.local` 自动加载三个测试配置，示例为 [`.env.example`](../../.env.example)。`CI` 或 `GITLAB_CI` 非空时不会读取该文件；GitLab Variables 的配置方式保持不变，缺失密钥不使用本地文件兜底。本地配置优先级见[集成指南](manual-integration-testing.md)。

### 手工配置项

| 变量 | 是否必需 | 是否密钥 | 使用任务 | 值的来源或默认值 |
| --- | --- | --- | --- | --- |
| `QWENWORK_OPENAPI_API_KEY` | 所有集成测试必需，无默认值 | 是 | `test`、`integration` | 被测环境的专用测试 API Key，需具备管理查询、部门/空用户组/三类分类 CRUD 与测试用户 Token 申请权限，并与 baseURL 对应。 |
| `QWENWORK_TEST_QID` | 默认完整集成及 CI 必需，无默认值 | 否，测试用户标识 | `test`、`integration` | 已授权测试用户的 QID；用户须已激活、有有效席位、网页准入并在应用授权范围内。CLI `--qid` 优先于该变量，本地仅在显式 `--smoke` 时可省略并只测管理侧。 |
| `NPM_TOKEN` | 发布必需，无默认值 | 是 | `publish` | npmjs.org 发布身份的 granular access token，需有 `qwenwork-enterprise-sdk` 发布权限；详见下文。 |
| `QWENWORK_BASE_URL` | 可选覆盖，已有默认值 | 否 | `test`、`integration` | 默认 `https://stable.dev-vpc.qwenwork.cn`；必须为 HTTPS origin，无尾斜线、路径、查询参数或内嵌凭据。 |

以上配置项均选择 **Variable** 类型，不能选择 File：脚本读取的是值，File 类型提供的文件路径不会被当作密钥文件读取。具体设置如下：

| 变量 | Environment scope | Protect variable | Visibility | Expand variable reference |
| --- | --- | --- | --- | --- |
| `QWENWORK_OPENAPI_API_KEY` | `*` | 不勾选：普通分支/MR 也要执行集成测试 | Masked；支持时选 Masked and hidden | 不勾选 |
| `QWENWORK_TEST_QID` | `*` | 不勾选：普通分支/MR 也要执行 App 检查 | Visible | 不勾选 |
| `NPM_TOKEN` | `npmjs` | 勾选 | Masked；支持时选 Masked and hidden | 不勾选 |
| `QWENWORK_BASE_URL`（仅覆盖时添加） | `*` | 不勾选：各分支应使用相同的授权测试入口 | Visible | 不勾选 |

测试 Key 需能提供给受信任的普通分支/MR。仅设为 Protected 会导致这些流水线读不到凭据；Masked 负责日志遮蔽，并不隔离恶意分支代码。应使用专用测试身份并按项目权限控制哪些代码可以运行。[GitLab 变量规则](https://docs.gitlab.com/ci/variables/)

将 `develop`、`main` 都配置为 Protected branches；发布脚本会校验 `CI_COMMIT_REF_PROTECTED=true`。受保护变量仅提供给符合 GitLab 保护规则的流水线；fork MR 默认不能取得父项目变量，缺少测试凭据会明确失败。只在确认来源可信后按项目权限运行，不能为 fork 自动暴露凭据。[GitLab 变量规则](https://docs.gitlab.com/ci/variables/)

`publish` 的 `environment: {name: npmjs, action: prepare}` 用于取得该环境作用域变量，不创建 Runtime 部署。[GitLab environment action](https://docs.gitlab.com/ci/environments/#access-an-environment-for-preparation-or-verification-purposes)

在 npmjs.org 为发布身份创建 granular access token，选择可直接发布的包读写权限；无人值守发布需要 token 允许 bypass 2FA，且满足包自身设置。配置有效期并轮换；首次发布须确认该无 scope 包名可由此身份创建，后续可将 token 限定到该包。仓库不改变现有 `UNLICENSED` 许可，也不把 registry 可访问当作拥有发布权的证据。[npm token 配置](https://docs.npmjs.com/creating-and-viewing-access-tokens/)

### 已由配置或脚本提供

以下值不需要在项目 Variables 中重复添加：

| 名称 | 提供位置与当前值 | 用途 |
| --- | --- | --- |
| `npm_config_cache` | `.gitlab-ci.yml`：`$CI_PROJECT_DIR/.cache/npm` | npm 缓存目录。 |
| `TMPDIR` | `.gitlab-ci.yml`：`$CI_PROJECT_DIR/.cache/agent-build/tasks/ci/tmp` | 测试与工具临时目录，job 启动时创建。 |
| `npm_config_userconfig` | `publish-ci.mjs`：任务目录内的临时 npmrc 路径 | 给发布子进程提供 registry 认证配置，结束时删除文件。 |
| `npm_config_tag` | `publish-ci.mjs`：按分支生成 `dev` 或 `latest` | 校验发布版本与标签；`NPM_CONFIG_TAG` 只是门禁的备用读取名称，不需另设。 |

registry 固定为 `https://registry.npmjs.org/`，由包配置与发布脚本校验，不需要额外配置 registry 变量。App Token 根据配置的 QID 在运行时申请，无需单独配置 APP Token 或 OSS AccessKey；部门、文件、会话等闭环已默认开启；需要轻量手动查询时使用 `--smoke`，见[集成指南](manual-integration-testing.md)。

### GitLab 自动注入

这些是流水线上下文，不应手工添加或覆盖。变量是否有值取决于事件类型；例如 MR 中没有 `CI_COMMIT_BRANCH`，配置使用 `CI_PIPELINE_SOURCE` 判断 MR。[GitLab 预定义变量](https://docs.gitlab.com/ci/variables/predefined_variables/)

| 变量 | 当前用途 |
| --- | --- |
| `CI`、`GITLAB_CI` | 记录集成执行模式；发布必须来自 GitLab CI。 |
| `CI_PIPELINE_SOURCE` | 区分 push 与 MR；发布只接受 push。 |
| `CI_COMMIT_BRANCH`、`CI_COMMIT_TAG` | 选择 develop/main 发布通道，拒绝 Tag 发布。 |
| `CI_OPEN_MERGE_REQUESTS` | 普通分支已有 MR 时消除重复 push 流水线。 |
| `CI_COMMIT_REF_PROTECTED` | 发布保护分支校验；值必须由真实保护设置产生，不能手工写成 true。 |
| `CI_COMMIT_SHA` | 核对 checkout 与流水线提交。 |
| `CI_PIPELINE_ID` | 写入发布结果，关联远程流水线。 |
| `CI_PROJECT_DIR` | 构造 npm 缓存和临时目录。 |

仓库读取使用 Runner 已配置的 `origin`。当前脚本不要求额外的 GitLab PAT 或 SSH 私钥；Runner 仍需能完成 checkout 与 `git ls-remote origin`，并访问 npmjs.org、stable 集成入口。

### 配置缺失时的表现

| 表现 | 应检查的配置 |
| --- | --- |
| `Provide QWENWORK_OPENAPI_API_KEY or --key-stdin` | 测试 Key 是否存在、类型是否为 Variable、scope 是否为 `*`；普通分支/MR 是否被 Protected 限制。 |
| `CI integration requires QWENWORK_TEST_QID or --qid` | 是否配置非空测试 QID、scope 是否为 `*`、是否误设 Protected；脚本不会自动选择用户或静默省略 CI 的 App 检查。 |
| `admin.appUserTokens.create` 失败 | QID 是否属于被测环境且已激活，用户席位、网页准入、应用授权与 API Key 权限是否满足条件。 |
| `An explicit --base-url or QWENWORK_BASE_URL is required` / HTTPS origin 错误 | 是否用空值或带路径/尾斜线的地址覆盖了默认 baseURL。 |
| `NPM_TOKEN must be provided...` | Token 是否存在、非空、无换行，scope 是否为 `npmjs`，分支是否允许取得 Protected 变量。 |
| `Protect develop/main before enabling npm publishing` | 在 GitLab 设置保护分支，不覆盖 `CI_COMMIT_REF_PROTECTED`。 |
| npm 发布被拒绝 | Token 有效期、包的发布权限、首次创建权限与 2FA 设置。 |

缺密钥时不静默跳过；集成测试失败不会运行发布 job。填写变量本身不代表凭据有效、Runner 网络可达或远程发布已验证。

## 版本与发布步骤

版本基数取 `package.json` 的 `x.y.z`，去掉已有预发布/构建后缀。当前 `0.1.0-dev.0` 的基数是 `0.1.0`。

| 通道 | 规则 | 示例 |
| --- | --- | --- |
| `dev` | `<基数>-dev.<Unix 毫秒时间戳>`；若相同版本已存在则递增时间戳 | `0.1.0-dev.1794900000000` |
| `latest` | 无稳定版或基数高于所有稳定版时使用基数；否则将 registry 最高稳定版的 patch 加一，忽略 prerelease | 首次 `0.1.0`，已有 `0.1.0` 时 `0.1.1` |

需要 minor/major 升级时主动修改仓库版本基数；自动 patch 不代替兼容性判断。npm 元数据只有 HTTP 404 视为未发布；认证/限流/网络/服务错误或非法数据均中止，不猜测版本。

1. 仅允许受保护 `develop`/`main` 的 push，核对 checkout SHA 与流水线 SHA。
2. 检查当前远端分支 HEAD 等于该 SHA；两分支共用 `resource_group: npm-publish`，串行分配版本并发布。
3. 从成功测试 job 下载的 dist 打包；版本通过 `npm version --no-git-tag-version --ignore-scripts` 仅写入 CI 工作目录的 package/lockfile，不回写分支或创建 Git Tag。
4. 检查版本/tag、tarball 名称与文件白名单，再检查远端 HEAD。分支已前进则失败，等待较新流水线发布。
5. 显式执行 npm publish tarball、固定 registry、`--tag dev/latest`、`--access public`。失败保持失败，不更新成功报告。重跑会重新分配可用版本，已有 npm 版本不覆盖。

临时 npmrc 只保存 `${NPM_TOKEN}` 引用，认证限定 `registry.npmjs.org`，完成或失败后删除；发布子进程不接收集成 API Key。默认本地 `npm publish` 仍被 `prepublishOnly` 拒绝，`npm pack` 可用于评审。认证配置遵循 [npmrc registry scope](https://docs.npmjs.com/cli/v11/configuring-npm/npmrc/)。

## 产物与验证边界

测试 job 无论成功失败都收集 `.cache/agent-build/tasks/sdk-integration/`（7 天），`test` 同时保留 dist；发布成功保留 `.cache/agent-build/tasks/npm-release/*.tgz` 与 `publish-result.json`（30 天），记录版本、tag、registry、提交、pipeline ID 和 tarball integrity，不包含凭据。

本地可用 `npm run check` 验证 mock 与发布脚本的隔离测试，`npm run test:package` 验证真实 tarball 消费。本地模拟使用替代命令与 npm 元数据，不发送 npm publish。触发规则和模拟发布通过不等同远程 CI 或 npm 发布通过；实际结果见 [Plan](../plans/2026-11-16-typescript-sdk-plan.md)。默认扩展集成套件也不替代 Spec 的完整 owner 路由及托管业务验收。
