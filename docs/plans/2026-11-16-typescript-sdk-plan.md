# TypeScript SDK 一期实施 Plan

- Status: Implemented (mock validated; partial manual integration; release gates pending)
- Owner: qwenwork-enterprise-sdk
- Updated: 2026-12-02

设计权威为 [Spec](../specs/2026-11-16-typescript-sdk-spec.md)。用户已授权实施并允许 managed_agent 纳入一期。初始 SDK 实现、mock 验证与 tarball 里程碑已完成；2026-11-17 用户提供 API Key、测试 QID 并最终指定 stable 环境，继续真实联调。同日后续要求将真实集成纳入 CI，并按 develop/main 分别发布 dev/latest 到 npmjs.org，见第 8 节；QID 环境配置的历史补充见第 9 节，Managed Agent 用例及部署复验见第 14 节。未覆盖的 owner 路由、场景和实际发布分别记录。

## 1. 工程与基线

独立工程、Git 仓库和 npm 包均为 `qwenwork-enterprise-sdk`，位于 `/Users/houfeng/Repositories/qwenwork-enterprise-sdk`。远程为 `git@gitlab.alibaba-inc.com:QwenWorkAI/qwenwork-enterprise-sdk.git`；CI 调整开始时分支为 `codex/sdk-integration-validation`、HEAD 为 `3ea6fff`（包含初始实现、手动联调与测试入口拆分），工作区干净。本次继续该分支，不提交或推送。11 月对齐 demo 分支，12 月以同步到本地的远程提交核对集成环境契约。

初始基线 `2bdd142e963c` 包含 339 项。第 12、14 节记录 11 月的 demo 分支对齐和实测。当前 SDK 固定在 `main@5a99a8752751f4bc42f71ceaf45bf2127bf236b8`，选入 211 个 Admin 和 130 个 App HTTP/SSE 操作。七个输入的来源及摘要见 [manifest](../../openapi/manifest.json)。

## 2. M0：契约和工具

- [x] 固定提交读取六份契约，对照公开 APP Markdown，提取 339 项白名单与可达 Schema 闭包。
- [x] 固定 `@hey-api/openapi-ts@0.99.0`（MIT；生成需 Node 22.18+），关闭客户端 singleton/自动认证。
- [x] 类型验证为 TypeScript 5.5.4 与 5.9.3；覆盖 JSON、multipart、nullable、SSE、204/HEAD 和文件。
- [x] ManagedSelection 六个字段与预检版本/摘要沿用 owner 类型；示例不自动接受可选缺项。
- [x] 原始快照不改，输入补正和重试差异显式登记如下。

| 差异 | 当前处理 | 正式发布门禁 |
| --- | --- | --- |
| 4 个 Managed Connector Huma 操作漏嵌入参数 | normalize-openapi.mjs 补同一 owner DTO 与公开页已有字段，其余参数复用普通连接器 Schema；原始快照不改，上游修复后补正失效并报错 | owner 修复生成入口，移除补正后跑真实路由 |
| 3 个 builtin connector Header 必填但 x-idempotency=none | 要求并发送幂等键；自动重试关闭 | owner 统一元数据与幂等证据 |
| 反馈 form:request_id | 保留正文业务字段，不虚构 Idempotency-Key，不自动重试 | owner 路由验证 |
| SSE id Schema 为 integer | 帧 id 原样字符串，恢复边界由调用方确认 | 真实 SSE 联调与 owner 表示修正 |
| 创建字段表漏 managed_agent | SDK 类型/Spec/示例按已批准的 owner DTO 公开；不修改服务端运行行为 | 上游字段表、错误说明、同级更新日志及文档同步 |
| int64 超出 JS 安全范围 | 不安全输入/分页位置拒绝，不擅自将 owner number 改 string | owner 确认响应范围/兼容表示，未确认方法不正式发布 |

四项输入补正：appGetManagedConnectorConnection、appCreateManagedConnectorConnectSession、appCompleteManagedConnectorAuthorization、appCancelManagedConnectorAuthorization。依据为固定基线的 [Biz DTO/Huma 注册](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/2bdd142e963cf4a5ef2491c71c808de2e423ce55/packages/qwenwork-biz-service/internal/transport/http/openapi/app_connector_authorization.go) 与公开 `api-ai-assets-*-managed-*.md`。未导出的嵌入类型未完整投影；已有 URL、字段与权限不变。三项重试关闭操作：appConfigureBuiltinConnector、appInstallBuiltinConnector、appUninstallBuiltinConnector。

## 3. M1–M4：实现

- [x] 独立 package/锁文件/ESM/CJS/types；运行时 npm 依赖为零，App 与 Admin 导出隔离。
- [x] 同一映射生成 339 基础绑定/public aliases；全部 99 个生成文件比较，包括新增/遗失文件，摘要/外部引用/覆盖冲突失败关闭。
- [x] 请求核心：origin、凭据互斥与实例隔离、provider 取消、单一 SDKPromise、wire 编码、媒体解析、错误与元数据诊断。
- [x] 单层重试、总预算、Retry-After/抖动、稳定键/正文；非幂等响应丢失、401/403/409 不重放。
- [x] 基础方法类型与负向用例；页码、游标、opaque next_page、offset 和嵌套信封分页，惰性读取、过滤保留、重复游标保护。
- [x] SSE UTF-8/多行/CRLF/CR/注释/心跳、未知事件、订阅错误、提前 EOF、显式恢复和 close/break/abort 释放；不自动重连/取消回合。
- [x] single 上传 create→独立无业务认证 PUT→complete，总预算、完成重放、阶段错误、complete 重试；不重试 PUT、不自动删除/换键/代理回退。
- [x] 中英文 README、管理/托管/上传/会话/SSE 可编译示例；独立 GitLab CI 配置已写入，远程未运行。
- [x] 仅 SDK 文件的隔离目录完成离线安装、重生成、编译、测试和 tarball 消费；兼容矩阵结果见下一节。

## 4. M5：初始 mock 验收

契约生成测试只证明 SDK 编码，手写故障用例检验生命周期；浏览器使用打包产物与真实本地 HTTP/HTTPS mock 验证运行时/CORS。均不代表生产 owner 或真实权限链路。

| 检查 | 结果 | 入口 |
| --- | --- | --- |
| TS 5.5.4 / 5.9.3 类型、示例、负向用例 | PASS | npm run typecheck / typecheck:current |
| 生成漂移 | PASS：99 文件、339 操作 | npm run check-generated |
| Node 22.22.0 单元与 mock 契约 | PASS：386 tests，含 339 操作子用例 | npm run test:mock |
| Node 24.4.1 同一测试 | PASS：386 tests，零失败/跳过 | npm run test:mock |
| npm tarball 独立安装、ESM/CJS、两版 TS | Node 22.22.0 / 24.4.1 PASS | npm run test:package |
| Chromium 159.0.8154.6 / Firefox 159.0 / WebKit 27.2 | PASS：实际本地跨域 HTTP/HTTPS mock | npm run test:browser |
| 仅 SDK 文件、离线安装重建 | PASS：仅 SDK checkout，无服务端源码依赖 | npm run test:standalone |
| 服务端文档/架构门禁 | PASS：Go 1.26.10，本地门禁 | make repo-check architecture-check |
| 远程 CI / MR / CR / npm 发布 | 本次 NOT RUN | 未触发远程流程；已有初始提交不代表上述门禁已通过 |

临时日志/报告位于 `.cache/agent-build/tasks/sdk/`，不进入 tarball；包、浏览器与独立重建分别生成 package-result.json、browser/result.json、standalone-result.json。用最终实际结果更新本表，不把临时绝对路径写进生成配置。

339 项的逐操作 Method/Path、公开方法、媒体、重试、分页与 mock 用例入口见[生成覆盖矩阵](../../src/generated/coverage.json)。其真实路由/环境 NOT_RUN 是生成基线；独立真实运行证据见第 6 节，不手改生成文件。另生成 64 个集合 iterate；非集合 retrieve 保留原始分页响应。输入被篡改、选择缺项、外部 Schema 引用有反向用例。

浏览器测试发现并修复了原生 fetch 的 Window receiver 绑定问题。Firefox 在本机 macOS 27 的默认 app-data 路径无法启动，测试改用专属 MOZ_APP_DATA / MOZ_LOCAL_APP_DATA 目录后通过；仅使用新建的测试数据目录，不修改用户资料或系统隐私权限。依据：[Mozilla 问题记录](https://bugzilla.mozilla.org/show_bug.cgi?id=2060476)。

## 5. 架构复核

使用架构 Review checklist 对当前实现作语义复核，SDK 证据与服务端 Go 门禁分别记录。

| 项目 | 结论与修正 |
| --- | --- |
| 权威/范围 | SDK 独立工程，业务 Schema 属于 owner；补正与未解决差异可见，未改服务端业务 |
| 依赖/构造 | admin/app → generated/core/helpers；core 不导入业务 DTO；SSE factory 在 App 构造时注入，无全局客户端 |
| 外部调用/生命周期 | 只有一层重试；API/OSS 认证隔离；已修正正文超时 reader 释放、SSE 中断归类和浏览器 fetch receiver；手动跳转的浏览器限制明确 |
| 缓存/持久化 | 运行时不适用：无 Token/授权/恢复位置存储；构建快照固定版本与摘要，漂移失败关闭 |
| 调度/副本 | 不适用：scheduler 为远端业务资源，无后台刷新或副本协调 |
| 安全/诊断 | 无 Cookie 回退/任意认证 Header 覆盖；仅元数据诊断；SDK 不代替服务端授权或用户确认 |
| 验证 | 类型、mock、浏览器、tarball 各自提供证据；上游缺口和真实环境不记 PASS |

## 6. 手动真实联调（2026-11-17）

以下为当时的执行记录；CI 拒绝行为已由第 8 节的新策略替代，报告及原始 JSON 不追改。

执行入口为 `npm run test:integration`，参数、凭据注入、范围与恢复见[手动指南](../guides/manual-integration-testing.md)。CI 配置保持不变；脚本在 CI 环境直接拒绝。完整场景 runId 为 `integration-2026-11-17T06-13-38-349Z-ef5e06b1`，结果 **30 PASS / 4 FAIL**，详见[报告与原始 JSON](../reports/2026-11-17-integration-validation.md)。该轮涉及 30/339 个 operation，26 个进入成功流程；部署版本未知。

- [x] 管理读取、两页用户迭代、空搜索、无效 key 401。
- [x] 唯一部门创建、同键重放、409 异内容冲突、更新、删除与清理回读。
- [x] 指定用户 Token→40 字节真实 OSS 上传/下载核对→附件会话→SSE→最终回合标记；显式 Last-Event-ID 建连。
- [x] 本轮部门、文件、会话全部清理；密钥、Token、业务正文和签名 URL 未写入报告。
- [x] 真实失败揭示上传示例/夹具的相对路径错误；按 Barn 约束改为网盘绝对路径。回合观察增加有界等待，未改变 SDK 业务重试或轮询行为。
- [ ] Admin/App 的 Agent/Environment 四个目录入口均 404；管理侧为 `authn_openapi_not_enabled`。保留失败，不修改部署、鉴权或选择其他路径绕过。

首次 UAT DNS 失败、相对路径 400 和立即回读 turn 未结束均保留原 run 记录；复测不覆盖它们。这里只验收具体场景，不宣称全部操作、所有权限边界或托管执行已验证。

本次修改后的本地回归：`npm run check`（386 tests）、Node 24.4.1 同一测试（386 tests）、TS 5.9、tarball ESM/CJS/两版类型、三浏览器 mock、format 与文档链接检查通过。验证了真实命令在 `CI=true` 时先于凭据读取/网络调用失败；`.gitlab-ci.yml`、运行时源码、契约快照与锁文件无差异。联调脚本/报告 SHA-256 和清理记录复核通过，凭据特征扫描未发现 key 或 Token。日志位于 `.cache/agent-build/tasks/sdk-integration/`；本次未重跑独立 checkout 离线重建，其历史证据仍见第 4 节。

## 7. 测试入口分阶段（2026-11-17）

以下保留入口拆分时的验证记录；真实集成随后纳入 CI，见第 8 节。

- [x] 新增 `test:mock`，承接原 `npm test` 的全部单元/mock 用例；`test:integration` 保留独立入口与原场景参数。
- [x] `npm test` 依次调用两阶段，mock 失败立即停止；附加参数仅转发给集成阶段，缺配置或真实失败不转换为跳过/成功。
- [x] `check` 显式调用 `test:mock`；现有 CI 和 `test:standalone` 经 `check` 保持无真实环境依赖，集成脚本仍拒绝 CI。
- [x] 同步中英文 README、Spec 和手动指南，说明环境配置及显式写入参数。

本次验证：

- `CI=true npm run check` 通过，386 项 mock 测试全部通过，未启动集成脚本；`CI=true npm run test:standalone` 的离线安装、生成、编译、mock 和 tarball 消费通过。
- 实际 `npm test -- --base-url https://stable.dev-vpc.qwenwork.cn --key-stdin` 按顺序完成 mock 386 PASS→集成默认读取场景 13 PASS / 2 FAIL / 2 NOT_RUN，参数正确进入第二阶段，整体退出码为 1。两项失败仍是 Admin 托管 Agent/Environment 入口的 `404 / authn_openapi_not_enabled`；本轮未传写入参数或 QID，未创建部门、文件、会话或用户 Token。
- 未配置环境时，mock 通过后集成阶段明确报错并退出 1；模拟 mock 子命令退出 17 时，真实 npm 编排保留该退出码且不启动集成；独立 `test:integration` 的 CI 拒绝检查通过。
- package 格式、文档链接和差异空白检查通过；`.gitlab-ci.yml`、集成脚本、SDK 运行时和锁文件保持不变。

新联跑 runId 为 `integration-2026-11-17T08-15-18-065Z-3c9a090a`，原始报告仍在 `.cache/agent-build/tasks/sdk-integration/`；阶段编排验证日志在 `.cache/agent-build/tasks/sdk-test-stages/`。不覆盖第 6 节既有完整业务场景证据，不把本轮默认读取范围当作完整集成验收。

## 8. 分支 CI 与 npm 发布（2026-11-17）

以下保留首次 CI 接入的实施与验证记录；QID 和暂未上线用例策略已由第 9 节补充更新。

- [x] 用户确认 registry 为 npmjs.org；包名固定为 `qwenwork-enterprise-sdk`，public access，保留现有许可证条款。
- [x] develop/main push 安装构建后执行 `npm test`，成功后分别发布 dev/latest；其他分支 push 与 CR/MR 仅执行 integration，普通分支有 MR 时消除重复 push 流水线。
- [x] 移除集成脚本的 CI 拒绝；复用默认只读场景，报告区分 manual/ci，失败阻断不改变。
- [x] dev 使用基数 + 毫秒时间戳；latest 使用较高基数或递增 registry 最高稳定版 patch。版本仅写 CI 工作目录，不提交/回写/创建 Tag。
- [x] 发布复用测试 dist 制品，共用互斥组，校验 protected push、SHA/远端 HEAD、npm registry、版本/tag 与 tarball 白名单。临时 npmrc 使用变量引用并在 finally 清理，发布子进程移除集成 API Key。
- [x] 增加发布策略与真实脚本入口的隔离测试，使用 mock git/npm/metadata，不实际发布。
- [x] 同步中英文 README、Spec、集成指南及 [CI/变量/发布指南](../guides/ci-and-publishing.md)。
- [x] 补全 CI 环境变量与密钥清单：两个手工密钥、可选 baseURL、Variable/Masked/Protected/环境作用域/值展开设置，以及脚本内部变量、GitLab 预定义变量和缺配置排查。逐项对照当前 CI 与脚本，文档不保存真实密钥；本次补充仅改文档。
- [x] 本地 `npm run check` 通过：99 个生成文件无漂移、TS 5.5.4、构建和 400 项 mock 测试；Node 24.4.1 同一套 400 项测试通过。新增 14 项发布测试覆盖版本、凭据配置清理、旧流水线、metadata/打包/发布失败与通道门禁。
- [x] TS 5.9.3、真实 tarball 独立 ESM/CJS/两版 TS 消费、格式检查通过；隔离目录用真实 npm version/pack 验证 dev/latest tarball 版本与 package-lock 一致，未运行 npm publish，原 checkout 版本保持 `0.1.0-dev.0`。
- [x] 本地 YAML 解析与 13 种触发矩阵模拟通过，确认发布依赖成功 test 制品；这不是 GitLab 服务端 CI lint 或实际远程流水线。
- [x] `CI=true npm run test:integration` 实际执行默认读取范围，结果 **13 PASS / 2 FAIL / 2 NOT_RUN**、退出码 1；mode 为 ci，全部实际请求均为 GET，清理为 NOT_NEEDED。两项失败仍为 Admin managed Agent/Environment 目录的 404；未创建部门、文件、会话或用户 Token。缺少 URL/凭据均明确失败。
- [ ] GitLab 设置保护分支、测试变量、npmjs 作用域发布凭据，首次远程 CI 与 npm 制品证据。

本轮验证日志位于 `.cache/agent-build/tasks/sdk-ci-release/`；真实 runId 为 `integration-2026-11-17T08-39-50-831Z-ba79643b`，原始报告位于 `.cache/agent-build/tasks/sdk-integration/`。本次未重跑浏览器和完整离线重建，历史结果见第 4、7 节。未修改 SDK 运行时、契约、锁文件或历史报告，也未提交、推送、运行远程 CI 或发布 npm。当前环境的托管目录 404 将阻断新流水线发布；CI 默认范围不代替下节完整验收。

## 9. QID 环境配置与未上线用例 skip（2026-11-17）

本轮基于干净的 `codex/sdk-integration-validation`、提交 `00f0cf2`，继续修改 SDK 仓库。用户要求 QID 支持环境配置、未上线 API 暂时 skip 并加 `todo://`；不添加 managed 测试环境开关。

- [x] 新增 `QWENWORK_TEST_QID` 读取，CLI `--qid` 优先；CI 缺少非空 QID 提前失败。本地仍可省略 QID，仅运行管理侧。`--app-flow` 同时接受环境 QID。
- [x] 集成用例执行入口使用 Node.js 内置 `node:test`，复用原生 skip 和失败退出状态；保留脱敏报告与清理逻辑，reporter 不打印原始 API 错误正文。
- [x] 4 个 Admin/App Agent、Environment 目录用例显式 skip、写明 API 未上线，并在调用处添加 `todo://`。请求延迟到测试回调中创建，跳过时不发请求，恢复只需删除对应 skip。
- [x] 报告增加 SKIP 计数，保留 PASS/FAIL/NOT_RUN；其他失败仍阻断发布，不基于 HTTP 状态自动跳过。
- [x] 新增 7 项 runner 隔离测试，覆盖环境 QID、参数优先级、CI 缺配置、本地可选身份、原生 skip 无请求、其他 404、Token 失败及 finally 清理。
- [x] 同步中英文 README、Spec、CI 与集成指南；CI 必需变量增加测试 QID，默认场景包含 Token 申请和 App 查询，部门/文件/会话写入仍显式开启。
- [x] `npm run check` 通过：生成、TS 5.5.4、构建和 407 项 mock 测试；Node 24.4.1 同套 407 项测试通过。新增测试固定 TAP reporter 后消除了 Node 22/24 默认输出格式差异；Node 22 的 7 项 runner 用例再验通过。
- [x] 本地 Node 24.4.1 以 `CI=true`、环境 QID 和此前授权 key 运行 stable 默认集成：**16 PASS / 0 FAIL / 4 SKIP / 2 NOT_RUN**，退出码 0；原生 runner 统计 20 个用例、16 通过、4 跳过，与 JSON 一致。4 个 skipped 用例请求数均为 0；NOT_RUN 为未显式开启的部门 CRUD、文件/会话流程。
- [x] 本轮申请了配置用户的 Token 并完成 App 查询，唯一 POST 是用户 Token 申请；未创建部门、文件或会话，清理为 NOT_NEEDED。Token/Key 未写入报告。
- [x] CI YAML 解析并与基线比较一致（仅增加 QID 配置提示）；分支、版本和发布规则保持不变。格式、文档链接与差异检查通过；远程 CI、npm 发布未执行。

本轮日志位于 `.cache/agent-build/tasks/sdk-ci-qid-skip/`，真实 runId 为 `integration-2026-11-17T09-08-44-434Z-509a0fb2`，原始报告位于 `.cache/agent-build/tasks/sdk-integration/`。本轮未重跑包消费、浏览器和离线重建，历史证据仍见前文。既有真实失败报告、SDK 运行时、锁文件与契约覆盖矩阵保持不变。SKIP 只解除当前未上线用例对 CI 发布的阻断，不代表这些 API 已验收。

## 10. 当前环境集成覆盖扩展（2026-11-17）

用户确认没有专用隔离组织或第二用户，先补当前环境可测范围；SDK 基线 `f10522a`，保留已有分支和历史报告。

- [x] 默认启用原部门与文件/会话闭环；增加显式 `--smoke` 保留轻量入口。两个 CI job 自动使用完整范围，设为不可被新 push 自动取消，以留出 finally 清理。
- [x] 增加管理配置/日志/分析、应用目录/安装/投稿/反馈读取，以及详情合法 ID 选择；分页按契约限制、日志窗口一小时。市场 slug 与安装状态 UUID 分开处理。
- [x] 增加空用户组/三类分类 CRUD、分类 revision 冲突、七天后触发的暂停调度任务 CRUD/恢复/暂停、目录/文件复制与元数据/产物访问收藏私有分享、会话详情/事件/输出/置顶改名回读。
- [x] 默认本地/CI 均要求 QID；已启用失败与所有清理 PENDING 阻断。缺少实际详情夹具原生 skip 并说明原因，既有 4 个 managed skip + todo:// 保留，无新 managed 开关。
- [x] 全部 339 项每轮生成 operationCoverage/operationSummary；成功路径、负向验证、失败、skip、未执行分别统计，生成契约覆盖文件不手改。
- [x] 增加默认范围、配置前置、响应 nullable、真实证据归类、丢失创建响应后的归属清理和清理失败保留测试；更新 Spec、README、CI 与集成指南。
- [x] Node 22 `npm run check` 通过（99 文件生成无漂移、TS 5.5、构建、413 项 mock）；Node 24 `npm test` 的 413 项 mock 后执行真实集成，整体退出 0。
- [x] 格式、Git 差异空白、48 个本地文档链接、报告摘要/代码对应与凭据检查通过；CI YAML 解析后确认仅两个测试 job 的 interruptible 改为 false，触发/发布/制品/变量规则不变。
- [x] stable 实际 167 场景：**158 PASS / 0 FAIL / 9 SKIP / 0 NOT_RUN**；实际 operation 为 **156 PASS / 9 SKIP / 174 NOT_RUN**。207 次业务 HTTP、3 次 OSS。部门、空用户组、三类分类、暂停任务、目录/文件及会话清理均 PASS，无 PENDING。
- [x] 前两轮失败报告保留，最终证据和完整清单见[扩展验证报告](../reports/2026-11-17-expanded-integration-validation.md)及其 JSON。最新 runId 为 `integration-2026-11-17T09-35-49-003Z-a70eaeac`；日志位于 `.cache/agent-build/tasks/sdk-integration-coverage/`。
- [ ] 下节需要专用隔离身份、外部配置或特殊夹具的验收仍待补，不将本轮称为 339 项全覆盖；部署版本仍 unknown，远程 CI/npm 发布未执行。

## 11. 本地 .env.local 配置（2026-11-17）

用户要求将本机测试 Key、QID、baseURL 保存到 `.env.local` 并自动读取，CI 继续环境变量。基线为 `d850919`。

- [x] 使用 Node 内置 parseEnv，仅在本地集成阶段加载 SDK 根目录 `.env.local` 的三个测试变量；CLI/已有环境优先，CI/GITLAB_CI 不读取文件，无新增依赖。
- [x] 将此前授权配置写入本机 `.env.local`，权限 0600，Git ignore；增加可入库的空凭据 `.env.example`，核对 npm 包排除配置文件。
- [x] runner mock 入口改为隔离目录执行，避免读取开发者真实配置；补充本地加载、环境/CLI 优先级、CI 忽略、缺文件、空值与额外变量隔离测试。
- [x] 同步中英文 README、Spec、集成与 CI 指南；不修改 CI 分支、发布规则或 SDK 运行时。
- [x] Node 22.22.0 清除 CI、GITLAB_CI 和三个测试配置变量后直接执行无参数 `npm test`，自动加载 `.env.local`：419 项 mock PASS；真实集成 158 PASS / 0 FAIL / 9 SKIP，整体退出 0，部门/用户组/分类/调度/目录/文件/会话清理均 PASS。
- [x] Node 24.4.1 的配置/runner 共 15 项隔离回归通过，包含 CI 缺密钥不从本地文件补齐。
- [x] `git check-ignore` 确认本地文件被忽略、示例可入库；实际本地文件权限 0600。`npm pack --dry-run --ignore-scripts` 的清单无任何 `.env` 文件；日志、报告与待提交文件不含真实 Key/QID。格式及差异检查通过。

真实 runId：`integration-2026-11-17T10-16-16-218Z-0537bb18`，mode 为 manual；运行日志与审计在 `.cache/agent-build/tasks/sdk-local-env/`。没有修改或重写第 10 节历史报告，没有触发远程 CI 或发布。

## 12. Managed Agent OpenAPI 对齐（2026-11-26）

用户要求对齐 `demo/managed-agents-employee-web` 中正在测试验收的 Managed Agent API。本次通过 `git ls-remote` 确认分支 HEAD 为 `5bf6e31932fb39e41c0b0df5a241e31ab6fc57ad`，fetch 后直接读取固定 Git 对象；未切换或修改服务端两个已有工作树。SDK 延续当前 `codex/sdk-integration-validation`，未提交/推送/发布。

- [x] 白名单新增 4 个管理操作：发布申请查询、审批决定、下线申请、回滚申请；新增 10 个 APP 操作：2 个 Agent 查询、8 个会话/事件操作。
- [x] 移除上游已撤下的 10 个管理 Environment/Policy 和 2 个员工 Environment 查询；普通创建改为 `agent_id`，旧 `managed_agent` DTO 移除。总覆盖 341（211 Admin + 130 App），不是沿用旧报告的 339 分母。
- [x] 现有 Agent 配置、版本、归档、使用权策略及 7 个员工企业扩展保留；Console-only 发布提交/撤回不进入 SDK。逐项比对固定源提交，32 个公开 Managed 相关操作全部有映射（15 管理 + 17 APP），另保留原生 create-session。上游其他新增公开接口不随同步自动入选。
- [x] 自动协议头、公开 ID、nullable metadata 补丁、问答事件与中断、has_more/next_page 分页、error.type 与 request-id、写入不自动重试。
- [x] 复用 SSE 解析生命周期，增加独立 id 检查点、opaque 恢复、page 优先、正常 EOF 与任务/订阅错误区分；保留普通 SSE 的 done 与十进制游标行为。
- [x] 七个 managedSessions 操作的 Huma 未导出嵌入参数遗漏：按同提交的 `internal/api/claude/operations_spec.go`、`session.go` 和 `api-claude-*.md`，复用已公开 create/get 参数补正；原始快照保持投影，上游修复会触发 obsolete 失败。此前四个托管连接器补正仍适用。
- [x] README 中英文、可编译示例、Spec 与集成指南同步；旧 Environment runner 用例撤下。当时保留的两个 Agent 目录 skip，后续已在第 14 节删除并实际复验。

分支中的 `docs/guides/managed-agent-openapi-demo/ma-openapi-run-2026-11-23.md` 记录了平台侧两批验收，含 39 个场景和 7 个审批场景。这是读取到的既有记录，本次没有重跑，也不能替代本 SDK 在同环境的 Token、权限、沙箱和推理验收。

| 本次检查 | 结果 |
| --- | --- |
| `npm run check`，Node 22.22.0 | PASS：115 个生成文件可复现、TS 5.5.4/示例/负向类型、ESM/CJS 构建、433 项测试（含 341 个操作序列化子用例），0 失败/跳过 |
| `npm run typecheck:current` / `format:check` | PASS：TS 5.9.3；手写源码、脚本与测试格式 |
| `npm run test:package` | PASS：本地 tarball 独立安装、ESM/CJS 与两版 TypeScript 消费；包含新增 Managed Agent 方法 |
| `npm run test:standalone` | PASS：隔离的 SDK-only checkout 离线安装、生成、两版编译、433 项测试与打包消费，不依赖服务端 checkout |
| `npm run test:browser` | PASS：Chromium 159.0.8154.6、Firefox 159.0、WebKit 27.2；本地 HTTP/HTTPS mock 验证协议头 CORS、托管创建、错误、SSE 完整事件及独立检查点；原普通 SSE、上传和身份边界回归通过 |
| 源与文档核对 | PASS：7 份快照 SHA-256、32 个 Managed 操作逐项映射、43 个本地文档链接、`git diff --check` |
| 真实 Managed Agent 环境 / 远程 CI / npm 发布 | NOT_RUN；既有 stable 配置未证明支持本分支新入口 |

本次日志与产物在 `.cache/agent-build/tasks/sdk/`：`managed-check.log`、`managed-standalone.log`、`standalone-result.json`、`package-result.json`、`browser/result.json`。最初打包因默认 npm cache 的沙箱写入限制失败，改用仓库内既有 `.cache/npm` 后通过；浏览器回环监听获准后完成验证，未修改用户全局缓存或浏览器资料。格式化后两条负向类型注释位置变化已修正，两版编译及离线重建均在修正后通过。

迁移要求：消费者移除 Environment 选择与 `managed_agent` 参数；普通入口用 `agent_id`，固定版本使用 `managedSessions.create({ agent: { type: 'agent', id, version } })`。新接口完整封装不意味着提供服务端未实现的操作，也不改变正式发布待办。

## 13. 完整验收与正式发布待办

以下范围仍需独立证据；第 10 节的默认套件不自动覆盖这些场景：

- [ ] 全部 341 个真实 owner 路由/序列化夹具，记录双方提交；可以替换领域外部依赖，不能只拦截 SDK fetch。
- [ ] Admin 用户写入、两用户/跨组织拒绝，Agent 管理及发布审批；部门幂等及分类 revision 冲突已在第 10 节验证。
- [ ] 真实浏览器 CORS、更多产物类型与 SSE 中断/恢复边界；普通 Node 文件→会话→回合闭环已在第 6 节验证。
- [ ] 托管 Agent/版本选择→创建→消息/问答/中断→历史/SSE 恢复→软删除；验证版本固定、权限撤销、准备失败，及原 APP 回合/产物协作。
- [ ] OSS PUT/complete 丢响应注入；计划实际触发/run-once/重跑、资产安装、连接器授权。暂停未来任务生命周期、目录发现、single 上传与真实字节已在第 10 节验证。
- [ ] 上游公开字段/更新日志、Huma 缺口、幂等元数据、int64 范围修复或确认。
- [x] registry 与分支自动发布要求已由用户明确，版本规则见第 8 节。
- [ ] npm 名称归属、发布身份与公开分发条款核实；独立仓库 MR/CR/最新远程 CI 与真实发布证据。当前包仍为 `UNLICENSED`，本轮不改许可。

环境仅使用授权开发/测试环境及既有受控交付入口，不手工改 Runtime Cell、Secret、migration ledger 或权限。`prepublishOnly` 校验 CI 分支、版本与标签，`npm pack` 可用于本地评审。环境、制品和代码证据分别报告。

## 14. Managed Agent 两类用例补齐（2026-11-26）

用户要求用例区分 mock 数据与真实集成环境，并补齐 Managed Agent 用例。实现沿用既有两阶段入口，没有把 mock runner 的通过计作环境验收。

- [x] 新增 `scripts/integration-managed-agents.mjs`，完整集成默认执行；增加 `--managed-only` 独立入口，不触发无关部门/调度/文件流程。
- [x] 32 项 Managed operation 均有可执行场景：25 项配置/版本/禁用策略/新旧 App 查询/会话/事件操作，以及由显式专用夹具启用的 3 项治理、4 项固定连接器授权。另覆盖普通 `agent_id` 创建。
- [x] 生命周期覆盖 V1 会话在 Agent V2 更新后保持快照、旧版本 409、策略幂等/冲突、metadata 合并/null 删除、分页、SSE 检查点恢复、AskUserQuestion 回答、中断、软删除/归档。
- [x] 响应丢失按本轮名称与 metadata 恢复，finally 校验归属并清理；治理只拒绝本轮申请，连接器完成后断开本轮连接，授权申请取消与连接断开分开验证；不修改已有用户/授权策略来制造前置条件。
- [x] 新增 8 组集成流程 mock 回归及 2 组 runner 选择/部署失败回归。mock 验证 32 项可达路径、丢失响应恢复、外部连接/治理夹具保护和清理 PENDING；已有 Managed 协议/类型/通用契约测试保留。
- [x] 删除固定目录 skip；环境真实 404 保留 FAIL，缺少专用夹具或失败前置的依赖用例才记 SKIP。runner 摘要涵盖五个模块，凭据与专用夹具文件内容不进入报告。
- [x] `npm run check`：生成一致性、类型、构建及 **443 项 mock 测试通过，0 失败/跳过**；`format:check`、`git diff --check` 通过。日志 `.cache/agent-build/tasks/sdk/managed-integration-final-check.log`。
- [x] stable 环境两轮实际运行 `--managed-only`，均为 **2 PASS / 7 FAIL / 25 SKIP**，退出码 1；7 项入口全部 404，未创建业务测试资源。最终 runId `integration-2026-11-26T08-51-21-628Z-99d5f271`，报告的 runner 摘要与当前代码一致。详见[实测记录](../reports/2026-11-26-managed-agent-integration-validation.md)。
- [ ] 在支持固定契约的环境完成真实业务闭环、专用治理/连接器夹具验收；当前 stable 失败不能视作 SDK 通过，也不能用服务端已有验收替代。

本轮只补测试 runner、mock 回归和文档；没有重跑前一阶段的浏览器/打包矩阵，也没有提交、推送或发布。一次复验启动与构建同时发生，因 `dist` 尚未就绪而在发请求前失败；已等待构建完成后串行复验，启动日志与两轮环境报告分别保留。

## 15. Managed Agent 集成环境复验（2026-12-02）

已核对远程 demo 与 main 提交，区分创建响应和生命周期响应的状态，限定固定 Agent 版本连接器的来源，并保留模型列表原有的请求选项调用方式。已验证临时资源清理、按员工与 Agent 限定的调用策略、七条治理与连接器拒绝路径。

SDK 本地 450 项 mock、两版 TypeScript、ESM/CJS 包和三种浏览器验证通过。网页端模型授权生效后，员工可用的 15 个 Web 模型均在 17 个 Admin 候选中。stable 最终 54 个场景通过、0 个失败、7 个跳过。25/32 个托管操作成功执行，普通与托管会话均返回真实回复。3 个治理操作与 4 个连接器操作已有预期拒绝证据，成功路径待专用夹具验收。[实测与复现](../reports/2026-12-02-managed-agent-integration-validation.md)

## 16. npm 包名与会话协议入口调整（2026-12-02）

本节记录当前命名，前文保留各阶段的历史基线。npm 包改为 `qwenwork-enterprise-managed-agent-sdk`；GitHub 仓库保持 `qwen-work/qwenwork-enterprise-sdk`。

- [x] `app.sessions` 承载原 `app.managedSessions` 的 Managed Agents 兼容协议；原生操作迁入 `app.native.sessions`。
- [x] 更新资源映射并重新生成门面、类型和覆盖清单；OpenAPI 快照、操作 ID、HTTP 路由及后台资源不变。
- [x] 更新 package/lockfile、发布包名校验与包消费测试；仓库 URL、发布仓库限制和 workflow 仓库条件保持不变。
- [x] 更新中英文 README、迁移说明、示例、集成 runner 和类型/协议回归；两个协议入口操作相同底层资源，检查点保持各自语义。
- [x] `npm run check` 通过：生成一致性、TypeScript 5.5、构建及 467 项 mock/单元/契约测试，0 失败/跳过；TypeScript 5.9 和 `format:check` 通过。
- [x] 新包名下 ESM/CJS 安装与运行、两版 TypeScript 消费通过；两份 README 共 14 段 TypeScript 示例使用实际 tarball 中的类型编译通过。
- [x] Chromium、Firefox、WebKit 的 CORS、身份隔离、两套会话协议/SSE、上传与重定向 mock 验证通过；日志位于 `.cache/agent-build/tasks/sdk-api-rename/`。

版本基线仍为 `0.1.0-dev.0`。本节记录本地验证结果，真实集成由 PR 和发布的完整 GitHub Actions 流程验收。用户指定本次正式版本为 `0.1.2`，合入 main 后以 `release/0.1.2` 发布新包的 `latest`；已有 GitHub Release 与旧包版本保持历史事实。最终以远端 workflow 和 npm registry 结果确认发布。
