# 真实环境集成验证

`npm run test:mock` 运行单元/mock；`npm run test:integration` 默认运行当前环境可测的完整集成套件；`npm test` 先 mock、通过后再 integration。两阶段使用 Node.js 内置 `node:test`，任一阶段失败则整体失败。先运行 `npm ci` 和 `npm run build`。

2026-11-17 用户确认暂无专用隔离组织或第二个测试用户，因此覆盖管理与 App 查询、独立测试资源生命周期；现有用户/席位、组织策略和外部账号不作写入测试。2026-11-26 契约更新后，完整 341 项 operation 清单随每轮报告生成，未执行项不计通过。分支和变量配置见 [CI 与发布指南](ci-and-publishing.md)。

## 运行与默认范围

本地从仓库根目录的 [`.env.example`](../../.env.example) 创建 `.env.local`，填入授权环境的配置。已有 `.env.local` 时直接编辑，不覆盖现有内容：

```bash
cp -n .env.example .env.local
chmod 600 .env.local
# 编辑 .env.local，填写 API Key 和测试用户 QID
npm test
```

`.env.local` 包含 `QWENWORK_BASE_URL`、`QWENWORK_OPENAPI_API_KEY`、`QWENWORK_TEST_QID`；模板不含真实 Key 或 QID。`.gitignore` 忽略本地文件并仅放行示例；npm 包采用白名单，不包含任何 `.env` 文件。本机已按用户授权写入此前确认的测试配置，权限为 `0600`。

集成阶段自动读取 SDK 仓库根的 `.env.local`，与调用时的工作目录无关；mock 阶段不读取它。仅导入以上三个变量，不加载 `CI`、`NODE_OPTIONS` 或发布凭据，不展开 shell 命令或变量。使用 Node 内置 `.env` 解析器，支持引号和注释，无新增依赖。文件不存在时继续使用环境变量，其他读取错误明确失败。

配置优先级为 **CLI（`--base-url`、`--qid`、`--key-stdin`）→ 已有环境变量 → `.env.local`**，已有环境变量即使为空也不被文件覆盖。`CI` 或 `GITLAB_CI` 非空时完全不读取文件，只使用 CI 注入的环境变量及显式 CLI；不会用本地文件补齐缺失的 CI 密钥。

只跑集成使用 `npm run test:integration`；也可沿用临时环境变量或 `--key-stdin`。默认本地和 CI 均需要 URL、Key、QID；缺配置提前失败，不静默跳过。URL 必须为 HTTPS origin，没有尾斜线/路径；不会跟随业务或 OSS 重定向。

| 组别 | 默认执行的场景 |
| --- | --- |
| Admin 查询 | 组织、用户/部门/席位、权限/角色、模型、分类/策略、客户端版本、环境包/变量、邮件配置、审计/AI/用户日志、分析快照、信任设备、个性化等；列表限制页大小，日志限制一小时，导出使用本轮唯一检索条件 |
| Admin 写入 | 唯一部门创建/同键重放/异内容冲突/更新/删除；空用户组、Skill/Connector/Expert Suite 分类创建/更新/回读/删除，分类校验乐观锁旧 revision 冲突 |
| App 查询 | 会话模式/置顶/最近列表、任务/执行/会话分组、资产目录/安装/投稿、内置连接器、额度/账单、产物能力/分类、文件搜索、反馈历史；详情只使用实际返回的合法标识 |
| 调度 | 创建暂停、七天后触发的单次任务，详情/修改/恢复/暂停/执行历史/会话分组/删除回读；不调用 run-once，不等候实际触发 |
| 网盘/产物 | 唯一目录、嵌套文件上传、复制、file_id 重命名、path 元数据回读、产物详情/预览/下载链接/访问/收藏/重命名/私有分享/缩略图状态；取消未上传会话并清理目录 |
| 普通会话 | 上传 40 字节标记文本并从 OSS 下载核对；附件会话/SSE/最终回合/显式续接；详情/子会话/事件/输出/队列读取、改名与置顶回读，最终删除会话和文件 |
| Managed Agent | 查询候选模型，创建、读取、更新及归档 Agent，检查版本分页与旧版本冲突。对本轮 Agent 和测试成员创建策略，验证幂等、启用及删除 |
| Managed App | 新旧 Agent 目录、详情/preflight；空会话固定所选版本并回读验证（使用临时 Agent 时还会在更新到 V2 后核对 V1 快照）、标题/metadata 合并和 null 删除、会话/事件分页、消息/SSE/检查点续接、初始事件/提问回答/中断、软删除；普通入口 `agent_id` 创建与删除 |
| Managed 专用夹具 | `--managed-fixtures` 提供专用 Console 发布 Agent 后验证下线/回滚申请、幂等重放、拒绝审批与清理；提供独立 API-key 连接器测试账号后验证固定版本授权查询/发起/取消/完成/断开清理。缺少夹具明确 SKIP |
| 拒绝路径 | 无效 Key 401、错误分页 400/422、同幂等键异内容 409、分类旧 revision 冲突、删除后 404；负向成功不算该 operation 的成功路径通过 |

无需再附加 `--department-crud --app-flow`，GitHub Actions 的真实集成 job 使用上述默认范围，并阻断未通过测试的合并和发布。现有参数仍兼容：

| 参数 | 作用 |
| --- | --- |
| `-- --smoke` | 显式选择旧的轻量读取套件；本地可省略 QID，仅验证 Admin。CI 仍要求 QID。不会创建部门、文件或会话 |
| `-- --smoke --department-crud` | 轻量读取加部门闭环 |
| `-- --smoke --app-flow` | 轻量读取加文件/会话闭环，需要 QID |
| `-- --managed-only` | 只执行组织/Token 前置检查及 Managed Agent 集成用例，需要 QID；不能与其他套件选择参数混用 |
| `-- --managed-fixtures FILE` | 可选专用夹具 JSON，适用于完整套件及 `--managed-only`；示例和隔离要求见下文 |
| `-- --qid QID` | 覆盖 `QWENWORK_TEST_QID` |
| `-- --key-stdin` | 从标准输入首行读取 Key，供安全输入管道使用 |
| `-- --output DIR` | 报告根目录，每轮始终新建 runId 子目录 |

`npm test -- --smoke` 等附加参数只转交集成阶段。`npm run check` 和离线重建仍只运行 mock，不需要环境。测试用户须已激活、有有效席位、网页准入且处于应用授权范围；测试 Key 须有上表管理查询和测试资源 CRUD 权限。runner 仅创建和清理本轮资源及其调用策略。企业模型策略由管理员配置。

## skip、失败和覆盖率

Managed Agent 先独立查询 Admin 与 App 目录及员工的 Web 模型列表。预期的业务拒绝单独校验 HTTP 状态和错误码。缺少专用夹具时仍验证未发布 Agent 的治理限制、越出固定版本清单的连接器和不存在的授权尝试。成功路径缺少会话或夹具时记 SKIP，已发出的请求按实际结果记入报告。[12 月 2 日实测](../reports/2026-12-02-managed-agent-integration-validation.md) · [11 月 26 日历史记录](../reports/2026-11-26-managed-agent-integration-validation.md)

不根据 404、403、503 等实际错误自动跳过。已启用场景失败、清理失败或清理仍 PENDING 均返回非零退出码并阻断发布；不得以重跑成功改写前次结果。会话 TTL 180 秒、SSE 上限 120 秒、回合收敛另有 15 秒；SDK 自动重试为 0。

每轮 `.cache/agent-build/tasks/sdk-integration/<runId>/report.json` 包含：

- 场景 `PASS/FAIL/SKIP/NOT_RUN`，与原生 runner 对应；`--smoke` 中未选择的流程保持 NOT_RUN。
- `operationCoverage`：固定契约全部 341 项及对应实际请求、场景和 HTTP 状态；`operationSummary` 单独计数。成功请求且所在场景通过才计 PASS；失败场景中的请求保守计 FAIL，负向验证单列 NEGATIVE_ONLY。缺少执行证据的操作明确 NOT_RUN，不缩小分母。
- 环境 origin、SDK 提交/工作区状态、五个集成模块合并 SHA-256（含 Managed 场景和本地配置加载器，不包含本地凭据/夹具内容）、契约提交、Node/模式、路由模板/请求 ID、清理状态。部署版本无法确认时为 unknown。

只校验响应声明的成功状态、顶层必需字段和基础类型（包含 OpenAPI 3.0 nullable/3.1 null），关键生命周期另做业务断言；不宣称递归 Schema、服务端 owner 路由或跨组织隔离已验证。报告不保存 Key、Token、QID、业务正文、Prompt、签名 URL。原生 reporter 仅收到脱敏错误。

## 数据与清理

完整运行会创建 1 个部门、1 个空用户组、3 个分类、1 个暂停的未来任务、1 个目录、少量文本文件/复制文件及 1 个短会话；会话会消耗模型额度。修改和删除仅针对本轮 UUID 名称/路径，清理前记录标识、创建后立即保存 ID，finally 清理并回读；调度恢复后仍在七天后的触发时间，结束即删除。产物分享只设 PRIVATE，不开放组织可见。

Managed 默认流程创建 1 个 Agent、一条临时调用策略、最多 3 个托管会话和 1 个普通 `agent_id` 会话。策略以禁用状态创建，随后仅对 `QWENWORK_TEST_QID` 和本轮 Agent 启用。使用已发布的测试 Agent 时，先验证临时 Agent 的可见性并删除临时策略，再启动会话。使用临时 Agent 时，清理会话后再删除策略。最后只归档本轮创建的 Agent。会话携带本轮 metadata，创建响应丢失时按时间、Agent 和标记找回。清理失败在报告中保留 PENDING。

每个场景完成后立即删除相应会话，最后统一核对回收结果。沙箱冷启动时，只有服务端明确回复消息尚未派发，runner 才重试这次发送。原生会话创建遇到已确认的用户启动锁冲突时也会限时等待。响应未知的写入保留原始失败。SSE 回复验证有 120 秒的总截止时间，心跳可以维持连接，但不会延长验收时间。

会话执行还需要该员工拥有 Agent 所用模型的权限。runner 从 Admin 的 Agent 候选模型与员工 `native.sessions.modes.list()` 中优先选取共有模型，并记录两边的数量。无共有模型时仍执行创建，以保留真实 HTTP 结果。模型服务拒绝解析时，脱敏报告记录 `model_access_denied`。控制台模型策略的命中验证默认选桌面端 `qwenwork_pc`。排查 App 模型列表为空时，在同一成员的命中验证中选择「网页端」`qwenwork_web`，并核对官方模型的适用端。

OpenAPI 新建的 Agent 可能通过依赖预检，但缺少启动会话所需的执行身份。runner 在启用临时策略前选择会话用的 Agent，避免临时白名单改变目录和分页结果。已有 Agent 只用于读取、预检和会话测试，不修改它的配置或策略。

- 通过夹具的 `app.agent_id` 和可选的 `app.agent_version` 可指定已有测试 Agent。指定的 Agent 不符合条件时，选择步骤失败，停止创建会话。
- 未指定时，从员工目录中查找标记为测试用途、没有工具、技能或连接器依赖且预检就绪的 Agent。若已创建临时 Agent，优先使用已发布、有所有者、模型可用、无自定义指令和私有依赖的测试 Agent。没有符合条件的候选时，使用本轮临时 Agent。
- 托管会话固定已选测试 Agent 的版本。普通会话入口只接受 `agent_id`。创建失败会保留原始结果，不会改用另一个 Agent 重试。服务端拒绝工具策略或运行环境时，报告记录 `managed_tool_policy_or_environment_unsupported`。

## Managed 专用夹具

单独运行：

```bash
npm run test:integration -- --managed-only
# 需要治理和外部授权场景时，再显式提供专用测试资源
npm run test:integration -- --managed-only --managed-fixtures .cache/managed-agent-fixtures.local.json
```

夹具可按需填写 `app`、`governance` 和 `connector`。可选的 `model` 指定 Admin 候选模型 ID，适用于指定模型复验。本机文件存放在 Git 忽略的 `.cache/` 中，权限设为 `0600`。CI 可通过受保护的文件变量传入路径。[夹具模板](managed-agent-fixtures.example.json)

- `governance`：专用 Console Agent，metadata 含 `sdk_integration_fixture: "true"`，处于 published 且无待审批申请，有两个已发布版本。填写当前发布版本和可回滚版本。普通 OpenAPI 新建的 legacy Agent 不满足此条件。用例提交下线/回滚申请并拒绝，验证幂等重放；finally 仅拒绝 `release_notes` 等于本轮 runId 的待审批申请，保留原发布配置。需要发布申请查询、下线、回滚和审批权限；不代办 Console-only 发布操作。批准路径和跨身份权限矩阵仍需专门环境验收。
- `connector`：固定 Agent 版本中已有的 `org` 连接器依赖、专用外部 API-key 测试账号，显式设 `disposable: true`。测试开始前必须未连接、未启用、无未完成授权或清理，且具有普通连接查询/断开权限。先发起并取消一次授权，再新建另一轮并完成；完成后使用普通连接器断开 API 清理共享连接，并等待最多 30 秒确认清理收敛。遇到其他授权尝试的标识立即拒绝清理，绝不撤销他人的连接。OAuth 浏览器交互不在该自动场景内。

新脚本在 `scripts/integration-managed-agents.mjs`，对应 mock 回归在 `test/integration-managed-agents.test.mjs`。mock 会覆盖完整 32 项调用以及响应丢失、部署失败、归属保护和清理失败；这些结果不计入真实环境报告。

清理支持按唯一名称找回丢失创建响应的资源；上传保留原始幂等键和参数用于显式恢复取消。目录与文件、收藏/分享状态一并清理。API 审计、Token 到期状态和删除历史可能保留；进程硬终止仍需按对应报告清理，下一轮成功不意味着上一轮已清理。不会删除传入的用户、应用或 API Key。

完整业务验收仍需要：隔离组织/第二用户（用户、席位、组织策略、跨组织拒绝）、可清理的模型/包/审批/设备夹具、外部 OAuth 身份、真实计划执行/交互问题/排队提示、更多产物类型与故障注入，以及确认支持本分支的托管环境与授权 Agent。具体缺口以报告为准，[Plan](../plans/2026-11-16-typescript-sdk-plan.md) 保留待办；不能宣称 341 项全通过。历史 339 项报告保留原分母和来源提交。
