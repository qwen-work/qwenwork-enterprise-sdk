# TypeScript SDK 一期规范

- Status: Implemented (mock validated; partial manual integration; release gates pending)
- Owner: qwenwork-enterprise-sdk

本规范定义 `qwenwork-enterprise-sdk` 的 TypeScript 一期范围与公共行为，配套[实施 Plan](../plans/2026-11-16-typescript-sdk-plan.md)。Git 仓库保持 `qwenwork-enterprise-sdk`，npm 包为 `qwenwork-enterprise-managed-agent-sdk`。初始实现以 mock 验收；2026-11-17 用户提供测试凭据、指定 stable 集成环境和用户 QID 后，增加独立手动联调。实现、mock 与真实结果分别记录在 Plan 和[联调报告](../reports/2026-11-17-integration-validation.md)；真实 owner 路由、受控环境和正式发布分别验收，不互相替代。

## 1. 目标与依据

以一个 npm 包提供管理 OpenAPI 与 APP 用户 API 的类型化调用，统一处理 HTTP、错误、取消、分页和 SSE，减少接入方重复编写协议代码。业务授权、组织隔离、资源归属、额度和执行状态仍由服务端 owner 决定。

当前契约固定在 `main@7adf3f22dce8d4f0cd587c2246bce91e47b79f8e`。操作按 HTTP Method + Path 计数。新增公开方法需要更新 SDK 的显式选择清单。

主要约束来源为[API 规范](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/2bdd142e963cf4a5ef2491c71c808de2e423ce55/docs/specs/2026-08-15-api-design-spec.md)、[功能排除清单](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/2bdd142e963cf4a5ef2491c71c808de2e423ce55/docs/specs/2026-08-21-openapi-auth-design.md#23-openapi-功能排除清单)、[用户 Token 规范](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/2bdd142e963cf4a5ef2491c71c808de2e423ce55/docs/specs/2026-10-29-app-user-tokens.md)及各服务生成契约。SDK 不以统一风格为由修改服务端路径、字段、分页或错误语义。

## 2. 一期范围

### 2.1 操作覆盖

一期目标为 **307 个管理操作 + 173 个 APP HTTP/SSE 操作，共 480 个基础操作**。辅助方法不重复计入该数量；这是当前基线的覆盖目标，不是全部接口已经通过 SDK 验收的声明。

| 客户端 / 资源 | 基线操作数 | 范围 |
| --- | ---: | --- |
| Admin | 307 | 管理契约内的组织、用户、AI 资产、模型、安全、额度、统计、日志、个性化、客户端和开放平台操作，包含用户 Token 申请 |
| App / native.sessions | 25 | 普通与托管 Agent 会话、Prompt、排队、回合、产物、事件历史、SSE、语音文本润色；不含三个 WebSocket 操作 |
| App / scheduler | 15 | 计划任务、执行记录、立即执行、重跑和会话分组 |
| App / ai-assets | 44 | 个人技能、更新查询、目录、安装、偏好、连接器授权、技能/套件提审，以及旧智能体查询、依赖预检与固定版本授权 |
| App / agents | 3 | 企业智能体列表、版本详情和连接器预检 |
| App / deployments、deploymentRuns | 10 | 部署生命周期、手动运行及运行记录 |
| App / sessions | 11 | 置顶、最近、已读位置、会话创建/列表/详情/更新/软删除，事件发送/历史/SSE |
| App / drive | 60 | 协作云盘、最近访问、文件、目录、资料中心、分享、容量及 OSS 直传 |
| App / quota、billings | 2 | 个人额度与积分流水 |
| App / feedback | 3 | 截图上传、反馈提交与本人历史 |

Admin 逐项核对管理契约与公开文档。APP 从[单接口文档](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/tree/7adf3f22dce8d4f0cd587c2246bce91e47b79f8e/packages/qwep-console-web/public/app-openapi)的 158 项中排除 3 个 WebSocket 操作，并保留 18 个仍在服务契约中的既有入口（7 个 AI 资产与固定版本授权操作、11 个个人云盘操作）。类型均由服务契约生成。

当前 173 个 APP 操作已逐项找到 Method、Path 与 operationId 对应关系。Session 和 Scheduler 的 source 文件不同，不能使用已退役 scheduler package 的契约。该静态对应不替代权限、副作用及真实调用验收。

### 2.2 一期辅助能力

- 分页资源提供 `iterate()`，按需逐页获取，不默认拉取全部结果。
- `native.sessions.events.stream()` 提供类型化 SSE 异步迭代、取消及调用方控制的断线恢复。
- `drive.uploadFile()` 提供单文件 OSS single 模式的申请、PUT 和完成登记流程。
- 原始 multipart/form-data、二进制导出、HEAD、204 等响应纳入基础操作支持。OSS multipart 的申请、完成、取消等公开操作仍覆盖；自动分片调度与断点续传辅助方法延后。

### 2.3 延后与明确排除

| 项目 | 一期处理 |
| --- | --- |
| 会话 `chat-ws`、通知 `notify-ws`、语音 `voice-input/stream` | 三个操作延后，不将 WebSocket 握手 GET 生成为普通 JSON 方法 |
| `waitForTurn()`、文本聚合器、多步骤 Agent 执行器 | 延后；一期使用回合查询与原始 SSE，先稳定完成、失败和中断语义 |
| React/Vue Hooks、其他语言 SDK、通用插件框架 | 延后，不为其预建 package 或运行时抽象 |
| Cookie/CSRF 登录、Console/Internal、AgentControl/AgentScoped 凭据 | 不纳入客户 SDK；不回退为员工 Cookie 登录 |
| License、API Key 管理、WebOffice、Barn 代理上传等功能排除项 | 按既有排除清单执行，不列为待补 SDK 方法 |
| 路径相同前缀下未纳入公开清单的 account-context、tracking、配置等操作 | 不自动纳入；新增须单独确认公开范围 |

### 2.4 托管 Agent 运行

当前基线新增 96 个管理操作和 43 个 APP 操作。管理端恢复环境管理，开放发布申请和撤回、模板审核等能力。APP 新增部署、运行记录、预检与会话读取位置。下文按时间保留之前的变更记录。

2026-11-26 扩展的能力如下，资源名使用 2026-12-02 调整后的命名：APP 提供独立 `agents` 查询与 `sessions` 会话/事件能力，使用用户 Access Token。原生 `native.sessions.create` 通过 `agent_id` 选择企业 Agent，旧 `managed_agent` DTO 已由上游移除；管理与员工端 Environment 操作同步移除。服务器解析默认运行配置，不由 SDK 代选资源或操作授权。

2026-11-26 的版本新增 4 个管理操作（发布申请列表、审批决定、下线申请、回滚申请）、10 个 APP 操作，撤下 12 个环境操作；总数由 339 变为 341。管理端配置、历史版本、归档、使用权策略及原 APP 资产查询/预检/固定连接器授权继续保留。Console-only 发布提交/撤回、Internal 执行控制与 SDK 多步骤执行器不在公开范围。

字段与限制以固定提交的七份 owner 契约及处理代码为准。分支已有环境验收记录不替代本 SDK 的真实调用证据；本次仅本地类型、协议、打包和浏览器 mock 验证。正式发布前仍须在已确认支持的部署版本验证用户 Token、授权、真实执行与恢复。

## 3. 包与依赖边界

工程与 Git 仓库保持 `qwenwork-enterprise-sdk`，无 scope 的 npm 包命名为 `qwenwork-enterprise-managed-agent-sdk`。本机目标目录为 `/Users/houfeng/Repositories/qwenwork-enterprise-sdk`；该位置只标识开发 checkout，不写入构建和生成配置。一期在 SDK 仓库根维护一个 TypeScript package，自持 `package.json`、锁文件、README、构建、测试、CI 和发布配置，不预建多语言 workspace。发布前核实目标 registry 中该包名的归属与发布权限，名称确定不等于包名已注册。

`qwenwork-enterprise` 保持服务端 API 契约权威；SDK 仓库持有自身实现与版本，通过 §5 的公开契约快照衔接。SDK 的正常生成、构建和包测试不依赖相邻服务端 checkout、本机绝对路径、submodule 或服务端私有实现。SDK 的版本与 npm 发布独立于服务端发布节奏，兼容性记录关联实际验证的服务端版本。

Spec/Plan 已迁入本 SDK 工程的 `docs/`，服务端索引只保留工程入口。服务端契约与业务规范保留原权威，通过固定来源提交引用；不维护两份可编辑的 SDK 规范副本。

| 导出入口 | 职责 |
| --- | --- |
| `qwenwork-enterprise-managed-agent-sdk/admin` | `QwenWorkAdmin` 与管理域公开类型；仅供服务端使用 |
| `qwenwork-enterprise-managed-agent-sdk/app` | `QwenWorkApp` 与用户域公开类型；支持 Node.js 和浏览器 |
| `qwenwork-enterprise-managed-agent-sdk` | 公共错误与请求选项类型，不创建默认客户端或共享凭据 |

依赖方向为“资源门面 / 场景辅助 → 生成的操作与类型 / 通用 HTTP 核心”。HTTP 核心不导入具体业务资源或服务配置；运行时不读取源码仓库、不访问服务私网地址、不依赖后端 `internal/` 或控制台实现。两个客户端共享不可变实现，每个实例独立持有 baseURL、凭据提供方与配置，不使用全局可变 client。

一期支持 Node.js 22、24，以及发布验证矩阵中的 Chromium、Firefox、WebKit 浏览器。发布 ESM、CommonJS 与对应 `.d.ts`，类型最低验证版本为 TypeScript 5.5，并验证选定的较新版本。其他运行时通过实际兼容测试后再声明支持。App 入口不得静态导入 `node:fs`、读取 `process.env` 或带入 Admin 实现；浏览器构建检查该边界。

## 4. 客户端 API

### 4.1 构造与认证

```ts
interface CommonOptions {
  baseURL: string;
  timeout?: number;
  maxRetries?: number;
  fetch?: typeof globalThis.fetch;
  onRequest?: (event: RequestDiagnostic) => void;
}

interface RequestDiagnostic {
  operation: string;
  method: string;
  route: string;
  status?: number;
  requestId?: string;
  attempt: number;
  durationMs: number;
}

type AdminOptions = CommonOptions & { apiKey: string };
type AppOptions = CommonOptions & (
  | { accessToken: string; tokenProvider?: never }
  | {
      accessToken?: never;
      tokenProvider: (context: { signal: AbortSignal }) => Promise<string>;
    }
);

interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
  maxRetries?: number;
  idempotencyKey?: string;
  requestId?: string;
}

type IdempotentWriteOptions = RequestOptions & { idempotencyKey: string };
type NoIdempotencyOptions = Omit<RequestOptions, "idempotencyKey"> & {
  idempotencyKey?: never;
};
```

- `baseURL` 是入口 Origin，SDK 追加各平面的路径。要求 HTTPS；仅显式本机 loopback 地址允许 HTTP 联调。拒绝 URL 用户信息、query、fragment 和额外 path，避免重复拼接 `/api/openapi/v1`。不自动发现环境，不改写到内部服务。
- 两个平面均使用 `Authorization: Bearer ...`：Admin 放入 API Key，App 放入用户 Access Token。构造参数互斥，凭据缺失、空值或浏览器使用 Admin 时明确报错，不提供浏览器密钥放行开关。
- `tokenProvider` 在每次逻辑请求以及新建 SSE 连接时解析一次，当前逻辑请求的重试复用同一凭据。SDK 不保存到文件或 localStorage，不建立后台刷新任务，不缓存用户授权事实。
- 调用方负责基于自己的可信登录态映射 QID、提前重新申请 Token、按用户隔离缓存。SDK 遇到 401/403 不自动签发 Token、不换用户、不回退 Cookie、不重放原写请求。公开 SDK 不提供内部 refresh/revoke。
- 浏览器业务 Fetch 使用 `credentials: "omit"`。SDK 不开放任意身份 Header 覆盖；业务契约声明的 Header 通过具体类型参数或 `RequestOptions` 映射，禁止调用方覆盖 Authorization 和 `X-Gw-*`。
- 自定义 `fetch` 属于接入方受信任扩展，SDK 不额外创建拦截器体系。API 请求拒绝自动跟随重定向；公开文件分享的契约化重定向按 §6.3 处理。

### 4.2 资源组织与方法命名

Admin 顶层资源沿用公开资源名的 camelCase，例如 `users`、`departments`、`organization`、`adminRoles`、`managedAgents`、`managedAgentPolicies`、`managedAgentReleaseRequests`、`skills`、`connectors`、`expertSuites`、`models`、`quotaPolicies`、`trustedDevices`、`appUserTokens`。`directorySync`、`analytics`、`personalization` 等多层资源保持有意义的子资源分组。

App 按 `agents`、`sessions`、`native.sessions`、`scheduler`、`aiAssets`、`drive`、`quota`、`billings`、`feedback` 分组。子资源使用 `native.sessions.events`、`native.sessions.turns`、`scheduler.tasks`、`drive.files`、`drive.directUploads` 等名称，管理配置与用户执行方法不放入同一个资源对象。

| 公共方法 | 对应操作 / 语义 |
| --- | --- |
| `admin.users.list(params?, options?)` | `openAPIListUsers`，返回原页码响应 |
| `admin.users.create(params, options)` | `openAPICreateUser`，options 必须含幂等键 |
| `admin.users.activate(userId, options?)` | `openAPIActivateUser`，无请求体；不隐式分配席位或申请 Token |
| `admin.managedAgents.list(params?, options?)` | `openAPIListManagedAgents` |
| `admin.managedAgents.retrieve(id, params?, options?)` | `openAPIGetManagedAgent` |
| `admin.managedAgents.versions.list(id, params?, options?)` | `openAPIListManagedAgentVersions` |
| `admin.managedAgents.update(id, params, options?)` | `openAPIUpdateManagedAgent`；保持服务端 POST 方法 |
| `admin.managedAgents.archive(id, options?)` | `openAPIArchiveManagedAgent` |
| `admin.appUserTokens.create({ qid }, options?)` | `openAPIIssueAppUserToken`，仅返回公开 Token 响应 |
| `app.aiAssets.agents.preflight(params, options?)` | `appPreflightManagedAgent`，只读检查当前用户的 Agent 及连接器依赖 |
| `app.native.sessions.create(params, options?)` | `create-session`，支持 agent_id；202 代表受理，不代表执行成功 |
| `app.native.sessions.turns.retrieve(sessionId, turnId, options?)` | 读取单个回合，保持业务状态与错误 |
| `app.native.sessions.events.stream(sessionId, params?, options?)` | `stream-events`，具体行为见 §8 |
| `app.scheduler.tasks.list(params?, options?)` | `list-single-scheduled-tasks`，不沿用内部 operationId 作为公开方法名 |
| `app.drive.files.retrieve({ file_id }, options?)` | `appGetDriveFile`，ID 原本在 query，不伪造路径参数 |
| `app.drive.directUploads.create(params, options)` | `appCreateDriveDirectUpload`，必须提供幂等键 |
| `app.drive.uploadFile(params, options)` | 组合辅助方法，见 §9，不是新增服务端 operation |

统一约定：集合查询为 `list`，单资源读取为 `retrieve`，写入为 `create/update/delete`，业务动作保留 `activate/archive/cancel/preflight` 等明确名称。路径 ID 按路径顺序作为前置参数，query/body 使用类型化参数对象，请求选项最后传入。不同位置的同名字段必须使用明确的 `query/body` 子对象消歧。

不能根据 HTTP 动词推测方法能力，例如不存在单用户 GET 就不生成 `users.retrieve()`。每个公开方法须在映射清单中绑定唯一的 source + operationId + Method + Path；名称碰撞或无法推导时生成失败，显式审查映射后继续。完整 480 项方法表在实施时由该清单生成，Spec 不手抄全部接口签名。

### 4.3 类型与返回值

- 保持 JSON/query 的原始字段名、时间字符串、单位、数组、缺省、`null` 和空字符串；不全局转 camelCase，不自动将时间变成 Date。
- request/response 类型分别生成，保留必填性和可空性。响应中的未知扩展字段保持在原对象中；开放枚举保留未知值，不自动解释成已知业务状态。
- JSON `int64` 不能一律承诺 JavaScript number 无损。输入数值超出安全整数范围时拒绝本地序列化；有可能返回超范围数值的字段在生成评审中登记，由 owner 确认安全范围或兼容的表示方案，未确认项阻塞该方法发布，不擅自改成 string。普通 SSE 帧 id 保留十进制字符串；智能体 SSE 检查点保留不透明字符串。
- 基础方法返回可 await 的 `SDKPromise<T>`；`withResponse()` 返回 `{ data, response, requestId }`。同一个请求对象只能触发一次网络操作，await 与 withResponse 不得造成重复写入。JSON 的 response 正文已经消费，不能宣称还能再次读取；流式返回在取得响应头后交付 reader。
- HTTP 204/HEAD 保持无正文语义，文件响应按媒体类型提供原始 Response/流。保留已发布业务信封，不全局解包 `data/result`，也不把 HTTP 200 的 `success: false` 或批量部分失败自动伪装为完整成功。反馈截图接口即包含此类[既有语义](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/2bdd142e963cf4a5ef2491c71c808de2e423ce55/packages/qwep-console-web/public/app-openapi/api-feedback-upload-images.md)。

### 4.4 托管 Agent 调用流程

2026-12-02 公共入口调整：原 `app.managedSessions` 改为 `app.sessions`，原 `app.sessions` 改为 `app.native.sessions`。两者是同一套服务端会话与 Agent 的不同协议入口，保留各自 HTTP 路由、请求/响应结构和事件检查点语义。原生入口传入 `agent_id` 后同样进入 Managed 配置解析与运行链路；不传时创建普通平台会话。类型前缀分别为 `Sessions*` 与 `NativeSessions*`。旧名称不作为兼容别名保留。

`app.agents.list/iterate/retrieve` 返回当前身份可用的 Agent；公开 ID 按原值传递，不剥离 `agent_` 前缀。`app.sessions` 封装十一个公开操作，路径统一为 `/api/openapi/app/v1/managed-agent/v1/sessions`。SDK 自动附加 `anthropic-version: 2026-10-21` 和 `anthropic-beta: managed-agents-2026-04-01`，调用方仍只提供企业用户 Token，不传第三方平台 Key。

| 调用 | 语义与边界 |
| --- | --- |
| `sessions.create({ agent, initial_events?, title?, metadata? })` | agent 为 ID 或 `{ type: 'agent', id, version? }`；省略事件创建 idle 会话，单条文本事件启动任务。默认配置由服务端解析，不重复发送已受理首轮任务 |
| `sessions.list/iterate/retrieve` | 保留 Agent/版本、状态、创建时间及不透明 page 过滤；列表在服务端按身份过滤 |
| `sessions.update(id, { title?, metadata? })` | metadata 为补丁，字符串写入，null 删除键；不提供运行工具或凭据更新 |
| `sessions.delete(id)` | 复用停止、资源释放和软删除，不声称物理擦除；不提供归档 |
| `sessions.events.send(id, { events })` | 每次一条文本 user.message、user.interrupt 或问答 user.custom_tool_result。回答关联问题事件 ID，text 内为用户明确选择的 `{ answers: string[] }` JSON；不自动作答或吞掉不支持输入 |
| `sessions.events.list/iterate/stream` | 历史与 SSE 保留同一事件对象；支持显式不透明检查点恢复，详见 §8.3 |
| `native.sessions.create({ agent_id, initial_prompt })` | 原 APP 入口，使用当前 Agent 版本；初始任务必填，返回 202 仅表示受理 |

输入从 owner Schema 生成，不写替代业务 DTO。契约保留 `environment_id`，但服务端仅接受默认值 `default`，通常省略。管理员可通过 `admin.managedEnvironments` 单独管理环境及版本。`aiAssets.agents.preflight` 与固定 Agent 连接器授权为保留扩展，不是新创建请求的参数准备流程，SDK 不拼入旧 digest/环境字段。

创建会话、发送事件和手动运行部署支持可选 UUID 幂等键，仅提供键时可重试瞬时故障。更新与删除会话不自动重试。结果未知时先查询，不能因超时推断未生效。错误保留 `error.type`、原始 body 和 `request-id`/`X-Request-Id`。创建返回 running 可能仍在准备，EOF、可选缺项或未知事件均不当作执行成功。管理下线/回滚依契约要求调用方传稳定幂等键；乐观版本和审批枚举保持 wire 语义。

## 5. 代码生成方案

### 5.1 输入与公开投影

下表是 `qwenwork-enterprise` 中的上游权威路径，用于导出和核验；SDK 生成器实际读取 SDK 仓库 `openapi/` 中已确认的公开快照。

| 来源 | 选择规则 |
| --- | --- |
| [qwenwork-openapi-v1.json](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/7adf3f22dce8d4f0cd587c2246bce91e47b79f8e/contracts/openapi/qwenwork-openapi-v1.json) | 管理 307 个操作；复核公开权限与排除清单 |
| [session-app-openapi.json](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/7adf3f22dce8d4f0cd587c2246bce91e47b79f8e/packages/qwenwork-session-mgmt/session-app-openapi.json) | 选择公开 Session HTTP/SSE 25 个操作，包含 §2.4 托管创建字段及可达类型，排除语音 WS |
| [session-openapi.json](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/7adf3f22dce8d4f0cd587c2246bce91e47b79f8e/packages/qwenwork-session-mgmt/session-openapi.json) | 只选择公开 Scheduler 15 个操作，不导出其他路由 |
| [qwenwork-biz-service.json](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/7adf3f22dce8d4f0cd587c2246bce91e47b79f8e/contracts/openapi/qwenwork-biz-service.json) | 选择 APP ai-assets、agents、quota、billings 49 个操作 |
| [qwenwork-barn-app.json](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/7adf3f22dce8d4f0cd587c2246bce91e47b79f8e/contracts/openapi/qwenwork-barn-app.json) | 公开文件 60 个操作，继续执行 EX-007/EX-008 |
| [qwenwork-client-platform-service.json](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/7adf3f22dce8d4f0cd587c2246bce91e47b79f8e/contracts/openapi/qwenwork-client-platform-service.json) | 仅选择 APP feedback 3 个操作 |
| [session-claude-openapi.json](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/7adf3f22dce8d4f0cd587c2246bce91e47b79f8e/packages/qwenwork-session-mgmt/session-claude-openapi.json) | 选择 21 个企业智能体会话、事件、部署和运行记录操作 |

实现时建立 SDK 自有的操作映射清单，保存 source、operationId、客户端、资源方法名，以及经核对的分页/重试/流式元数据。字段类型与业务校验只能引用 owner Schema，不复制手工 DTO；鉴权和 Scope 判定仍在服务端。通过显式操作白名单及可达 Schema 闭包生成最小输入，不按 URL 前缀或 tag 全量抓取。

公开字段投影优先由 owner 的生成入口表达。SDK 配置只负责经确认的操作选择与语言映射，不能单方面重写字段或修改 `contracts/`。输入存在规范/文档/运行时冲突时登记差异，不以生成成功视为兼容。

本次核对确认 4 个托管连接器操作的 Huma 描述遗漏了未导出的嵌入 DTO 路径参数。`scripts/normalize-openapi.mjs` 在生成输入内补入同一 owner DTO 与公开字段表已有的参数，并复用同一快照中普通连接器操作的参数 Schema；不修改原始快照、不新增业务 DTO。另外 7 个企业智能体会话操作遗漏 compatibilityInput/sessionInput 参数，依据同提交 `internal/api/claude/operations_spec.go`、`session.go` 及公开文档，复用 create 操作的协议头、retrieve 的 session_id Schema 显式补正。补正只限这些登记项，上游修复后检查失败，要求移除补正。来源与边界见 Plan 的差异记录；真实 owner 路由兼容性仍为正式发布门禁。

跨仓同步采用固定来源提交的显式更新：从该提交导出白名单操作及可达的公开类型，解决外部引用后保存到 SDK 的 `openapi/`。不能整份复制包含 Internal/Console 路由的混合契约；操作选择不能代替 owner 对公开字段的确认。同步清单记录来源仓库、提交、原文件路径与 SHA-256、公开快照路径与 SHA-256，以及投影/映射配置版本。

快照和清单在 SDK 仓库版本控制中一并更新，经兼容性检查和评审后用于生成。安装、构建、普通 CI 与 npm 发布不自动拉取服务端分支 HEAD，不从网络补齐未知 Schema。同步入口可显式接收来源 checkout 或导出制品，固定并核验提交/摘要；输入不完整或摘要不符时失败，保留上一份已确认快照。公开快照是生成输入，不是独立维护的第二套业务契约。

### 5.2 工具与生成边界

一期选用 `@hey-api/openapi-ts` 的 TypeScript、Fetch 与 SDK 插件生成内部类型和基础操作。SDK 生成脚本再依据已审查的映射产出资源门面绑定与公开类型导出，避免逐项手写 480 份转发逻辑；构造器、门面模板、错误、重试、分页、SSE 和上传辅助由 package 手写维护。生成器只作为开发依赖，生成时读取本地文件，不依赖在线 registry 托管 Schema。

采用可实例注入的 Fetch 客户端和内部 flat operation 输出，禁止生成的全局 singleton 承载用户凭据。所有 API 网络请求经过同一通用 HTTP 核心；传输重试只能有一层，生成代码不能额外重复重试、鉴权回退或自动解包响应。OSS 上传使用独立、无业务凭据的传输路径。

公共资源名称由已审查映射决定，不暴露生成器文件名、生成函数名和服务内部 DTO 名称作为长期 API。生成产物与手写文件分目录，禁止手改生成产物。不同来源的同名 Schema 在内部按 source 隔离，不仅凭名称合并。

生成器固定为 `@hey-api/openapi-ts@0.99.0`（MIT，构建需 Node 22.18+）；使用 TypeScript、Fetch 与 flat SDK 插件，关闭生成客户端 singleton 和自动认证。版本由 package-lock.json 锁定，生成支持代码附带 THIRD_PARTY_NOTICES.md。类型验证版本为 TypeScript 5.5.4 与 5.9.3。

### 5.3 可重复性与覆盖检查

生成流程为“校验源契约 → 校验公开清单/差异 → 选取操作与可达类型 → 生成基础代码 → 应用资源映射 → 类型检查 → 覆盖与排除检查”。

生成记录只包含源提交、各输入 SHA-256、生成器/配置版本和已选操作，不含机器绝对路径、当前时间或凭据。两次生成应字节一致；`npm run check-generated` 重建并比较全部预期文件，新增未跟踪输出也计入漂移，不仅运行 `git diff`。该检查由本地 `check` 执行，当前 CI 的分支门禁另见 §11。

每个入选操作必须恰好对应一个基础 SDK 方法，并有请求序列化、响应媒体类型和错误映射验证；辅助方法单独登记。公开 SDK 的声明文件、运行时代码、打包文件和示例都要检查排除项及内部类型泄漏。新接口不会自动加入 stable 导出。

## 6. HTTP、错误与请求生命周期

### 6.1 配置默认值

| 配置 | 一期默认与含义 |
| --- | --- |
| `timeout` | 30,000 ms；普通请求包含凭据解析、所有尝试及退避的总预算，可按请求覆盖 |
| `maxRetries` | 2；仅是符合重试资格请求的上限，不使非幂等写操作获得重试资格 |
| SSE 建连预算 | 使用 timeout，响应头到达后切换为流的空闲计时 |
| `idleTimeout` | SSE 专有选项，默认 120,000 ms；合法心跳也重置计时，不限制业务回合总时长 |
| `signal` | 中断凭据等待、退避、网络或流读取；中断不代表服务端回滚或停止执行 |

时间必须是正的有限数，重试次数为非负整数；非法配置在发送前报错。用户取消后不得继续下一次尝试或解析迟到的凭据开始新请求。

### 6.2 错误模型

统一导出 `APIError`、`AuthenticationError`、`PermissionDeniedError`、`NotFoundError`、`ConflictError`、`RateLimitError`、`APIConnectionError`、`APITimeoutError`、`APIAbortError`、`APIProtocolError` 和流/上传专有错误。HTTP 子类不能取代业务 `code`；缺失 code 的网关 HTML/文本错误仍可表示。

错误保留 status、code、details、requestId、headers、cause 与原始响应 body（unknown）。错误消息与默认日志不得直接拼入凭据、签名 URL 或完整正文。requestId 优先读取实际 `X-Request-Id` 响应头，不假设所有响应 body 都有相同追踪字段。类型声明不等同运行时校验；无效 JSON、错误媒体类型和不合法的流帧明确归为协议错误。

默认不输出日志；`onRequest` 在每次 API HTTP 尝试结束时收到诊断事件，`attempt` 从 1 开始，`route` 为不含实际 ID 的路由模板，未收到响应时没有 status/requestId。SSE 建连尝试在响应头到达时结束，流解析错误通过流返回，不重复产生 HTTP 诊断事件。回调异常不得改变请求结果或触发重试。Token、用户文本、文件内容、完整 query 和签名地址不进入诊断事件；OSS PUT 不向此回调暴露 URL。SDK 不增加授权缓存、持久化状态或遥测上传服务。

### 6.3 媒体类型与重定向

JSON、multipart/form-data、二进制和 SSE 按操作契约选择解析器，不用统一 JSON 解析覆盖所有响应。FormData 的 boundary 由 Fetch 实现生成；数组文件字段按原契约编码。

普通 API 与 OSS 请求使用禁止自动跟随重定向的策略。若入选操作明确以重定向返回文件内容（例如分享内容跳转），SDK 作为下载描述/原始响应处理，不带业务凭据自动跳转；浏览器无法读取跨域 manual redirect 的 Location 时，使用已公开的分享下载地址接口作为文档推荐路径，不能声称该跳转操作在浏览器返回了可读取的 Location。覆盖清单对该能力标注运行时限制，并分别验证 Node 与浏览器结果。

## 7. 幂等与重试

| 操作类别 | 自动重试资格 |
| --- | --- |
| GET/HEAD 读取与逐项审查通过的查询型 POST（含只读 appPreflightManagedAgent） | 网络临时失败、408、429、502/503/504；其他 5xx 须按操作证据显式登记 |
| 服务端确认支持幂等键的写操作 | 提供合法且稳定的幂等键、请求体可重放时，按同一临时错误规则重试 |
| 服务端确认本身幂等的命令，如直传完成 | 必须逐项登记依据；不根据 PUT/DELETE 名称自动推断 |
| 创建会话、申请用户 Token、创建托管智能体、反馈截图等未确认幂等的写操作 | 默认零自动重试；用户设置 maxRetries 也不能扩大资格 |
| 401/403、参数错误、业务 409、非临时协议错误 | 不自动重试，不换凭据或重写版本后再次提交 |

读取和写入均不因“有错误”直接重试。HTTP 500 等需要操作级证据，HTTP 200 的业务失败不进入通用重试。408、429、503 也不能覆盖非幂等写操作的限制。

幂等键在 required 操作的 TypeScript 签名中必填，并在运行时检查；optional 操作允许显式提供。未声明支持幂等键的操作不接受该选项，公共方法类型须收窄，JavaScript 调用误传时在本地报错，不能仅发送一个 Header 就暗示服务端已提供幂等保证。SDK 不替调用方随机生成后隐藏键，同一业务操作跨调用/进程恢复由调用方保存并复用。x-idempotency、Header 声明与实际实现不一致时阻塞该操作的重试配置。重复键但不同参数保持服务端冲突，不自动换键。

退避采用带抖动的指数增长；优先遵守有效的 `Retry-After` 秒数或 HTTP 日期，不早于服务端要求再次请求。超过剩余总预算时返回错误，不截短等待强行重试。不能重放的请求体、已经开始交付的 SSE 和主动取消均不进入普通 HTTP 重试。

## 8. 分页与 SSE

### 8.1 分页

`list()` 原样返回单页响应。具有已确认分页语义的集合额外提供 `iterate(params?, options?)`，返回 `AsyncIterable<Item>`，按消费速度获取下一页，支持 signal，不预取全部数据；非分页接口不生成 iterate。

分页描述按 operation 映射：页码接口消费真实 `page/page_size/total`，游标接口消费真实游标和结束标记。Session 的 `has_more` 是继续条件，不能仅凭 `next_cursor=0`、空页或页大小推断其他接口也结束。过滤条件跨页保留，游标原样传递，不解析、不加一。重复游标且宣称有更多结果时终止并报告协议错误，防止无限循环。每页使用独立请求预算；调用方 signal 覆盖整个迭代。

页码总量按实际契约识别 total、total_items 或 total_rows，并保留嵌套 page/data 信封；offset/limit 接口使用 total 或实际返回页长度判断结束。Managed 资源的 next_page 为不透明字符串，原样传回 page。提审记录同时支持两种模式：调用方提供 page/page_size 时按页码迭代，否则沿用 cursor/limit；不把页码模式缺省 next_cursor 误判为所有数据结束。

### 8.2 SSE 接口

```ts
interface StreamOptions extends NoIdempotencyOptions {
  lastEventId?: string;
  idleTimeout?: number;
}

// StreamParams 来自已发布 query：cursor、include_status。
interface SessionEvents {
  stream(
    sessionId: string,
    params?: StreamParams,
    options?: StreamOptions,
  ): SDKPromise<SessionEventStream>;
}

interface SessionEventStream extends AsyncIterable<SessionStreamFrame> {
  close(): Promise<void>;
}
```

返回 `SDKPromise<SessionEventStream>`，流实现 `AsyncIterable<SessionStreamFrame>`。使用 Fetch + ReadableStream 解析 SSE，支持拆分 UTF-8、跨 chunk 帧、多行 data、CRLF、注释和心跳。已知事件产生带判别字段的类型；未知事件通过独立 `UnknownEvent` 分支保留原始 event/data/id，不能伪造成已知事件或中断订阅。

SSE `id` 保留原始十进制字符串，与业务 `data.id`、`seq_id/seq_ids` 分开。Schema 中对帧 id 的数值描述不授权 SDK 做可能丢精度的 number 转换。`lastEventId` 映射到 `Last-Event-ID`；同时传 cursor 时须满足现有一致性规则。

一期不自动重连。连接在正常终止前中断时报告明确的流中断错误，由调用方在成功处理消息边界后保存 frame.id，并在新连接中传回。SDK 不把刚收到的 id 当成已经处理的确认，不承诺 exactly-once，也不重新创建会话或重新发送 Prompt。重复片段、聚合消息替换等业务合并遵循[现有事件说明](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/2bdd142e963cf4a5ef2491c71c808de2e423ce55/packages/qwep-console-web/public/app-openapi/api-stream-events.md)。

`prompt_response` 只表示一轮结束，流可以继续；`done/session_terminated` 按会话终止处理。SSE 订阅 `error` 帧转换为流错误并保留原始内容；业务事件中的执行 error 作为业务数据交付。未知事件、空回复和 `action_required` 均不推断为执行完成。

调用 `stream.close()`、传入 signal 或退出 for-await 循环会释放 reader、连接和计时器，不调用取消回合接口。服务端执行取消必须显式调用对应已公开方法。

### 8.3 企业智能体 SSE

`sessions.events.stream` 返回 `ManagedAgentEventStream`，解析生命周期与普通 SSE 共用。已知类型使用 owner 的 Event，未知类型保留 UnknownEvent。协议发送完整持久化事件，不是 token 增量；`session.error` 是业务数据，订阅 `error` 才抛 StreamError。

服务端批次之后单独发送 `id: <opaque checkpoint>` 与注释帧。只在完整帧读完后更新 `stream.lastEventId`，不能把事件对象 id 作为恢复游标。调用方应处理事件后才继续迭代、保存检查点并按事件 ID 去重；提前 break 可能尚未读到本批检查点，再连允许重复，不宣称 exactly-once。通过 lastEventId 或 page 显式恢复，page 优先；不要求十进制。新流保留已传入的检查点，未读完整的尾帧不得推进恢复位置。

该协议没有 done 帧：完整边界 EOF 结束订阅，残缺尾帧或网络错误抛错，EOF 本身不证明任务成功。调用方查询会话状态及历史；关闭/取消订阅不取消服务端任务。SDK 不自动重连、回答问题或重发事件。

## 9. OSS 单文件上传辅助

接口为 `app.drive.uploadFile({ file: File | Blob, path, mime_type? }, options)`，options 必须包含 idempotencyKey。Node 使用标准 Blob/File；文件路径、无限流、自动分片和进度回调不在首版辅助接口中。辅助方法的 timeout 是申请、PUT、完成登记合计的总预算，默认沿用客户端的 30,000 ms，可按文件大小显式提高；各步骤使用剩余预算，不能逐步重置超时。

`path` 是以 `/` 开头且不以 `/` 结尾的网盘绝对文件路径，例如 `/docs/hello.txt`；不是本地磁盘路径。相对路径会被 Barn 拒绝为 `400 / INVALID_ARGUMENT`。SDK 保持原值，示例与 mock 夹具遵循此 owner 约束，不静默添加前缀。

1. 用 APP 凭据请求 `directUploads.create`，固定 `upload_mode: "single"`，请求 size 与文件字节数一致。
2. 已完成任务重放可能没有 upload；按返回状态与公开完成契约取得结果，不强行解引用 upload 或重新创建任务。
3. pending 时向返回的 HTTPS 预签名 URL 发送文件。仅使用指定上传 Header，`credentials: "omit"`，不携带业务 Authorization、Cookie、默认 API Header 或追踪 Header；不跟随重定向。OSS PUT 首版不自动重试。
4. PUT 成功后调用 complete，返回最终 `file` 信息。只有 complete 成功才算 SDK 上传成功，不能以 PUT 200 或授权申请成功替代。

失败返回带 `stage`、已知 `uploadSessionId` 和 cause 的 `UploadError`；不把 uploadSessionId 当成业务会话 ID。完成响应丢失时可按已确认幂等的 complete 操作恢复。取消/失败不自动删除文件、不换幂等键重新申请、不退回 Barn 代理上传；调用方可显式取消已知上传任务。取消仅停止本地工作，不能保证已受理的服务端动作撤销。

基础直传方法继续保留 OSS multipart 契约，上传辅助不删除或改写这些类型。multipart/form-data 的反馈上传等操作使用各自协议，不复用 OSS uploadFile 流程。

## 10. 兼容性与发布

- SDK 版本遵循 SemVer；已公开方法签名、类型必填性、返回语义和默认重试策略的破坏性变化按 breaking change 处理，不能因为只影响编译就默认为 minor。
- 每个版本记录生成输入及已验证的服务端提交/发布版本。未知环境默认正常发送请求并返回服务端错误，不使用隐藏能力探测、不查询 runtime-configs、不静默回退旧路径。
- 服务端新增字段/枚举的兼容性按请求与响应方向评估；重生成不等同兼容验证。继续遵守 API 规范 §16.4 的人工处理边界。
- npm registry 为 `https://registry.npmjs.org/`，包名为 `qwenwork-enterprise-managed-agent-sdk`；许可证为 `Apache-2.0`，保留第三方许可证声明。GitHub 仓库仍为 `qwen-work/qwenwork-enterprise-sdk`。新包首次发布需要有权创建该包名的身份；本地 tarball 验证不代表已取得 registry 所有权或完成远程发布。
- 受保护 `main` 的 push 在完整 CI 通过后发布 `dev`，版本为 `package.json.version` 的 `x.y.z` 基数加 `-dev.<Unix 毫秒时间戳>`；碰撞则递增时间戳。GitHub Release 的名称与 tag 必须一致，格式为 `release/x.y.z[-betaN|-rcN]`，版本取自 tag；后缀作为 npm tag，无后缀为 `latest`。
- 发布由独立 job 执行，main 与 Release 共用互斥组。校验 checkout、流水线提交与远端 ref，旧流水线失败退出。版本和 lockfile 只修改 CI 工作目录，不写回 Git。`prepublishOnly` 拒绝本地和错误通道/版本发布；registry、tag、public access 显式指定，详见[发布指南](../guides/ci-and-publishing.md)。
- 公共 README/示例随 SDK 交付；改动既有开发者接口文档时按[文档同步指南](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/2bdd142e963cf4a5ef2491c71c808de2e423ce55/docs/guides/dingtalk-openapi-doc-sync.md)执行。实际向钉钉交付时接口与同级更新日志同批同步，本次内部 Spec/Plan 不触发远端同步。

## 11. 验收标准

2026-12-02 的 stable 联调中，32 个托管操作有 25 个成功调用、7 个验证了预期拒绝。员工取得 Web 模型授权后，普通和托管会话均已产生真实模型回复。治理与连接器的成功路径需要专用夹具。历史 339 项基线的完整扩展套件于 2026-11-17 运行，158 个场景通过、9 个跳过。[当前实测](../reports/2026-12-02-managed-agent-integration-validation.md) · [历史扩展报告](../reports/2026-11-17-expanded-integration-validation.md)

| 编号 | 必须满足的结果 | 证据要求 |
| --- | --- | --- |
| SDK-01 | 480 个入选操作各有唯一基础方法；3 个 WS、内部接口和明确排除项不进入导出；字段发布差异已解决 | 源提交与摘要、生成覆盖报告、完整方法映射、声明文件/包内容负向检查 |
| SDK-02 | 固定版本重复生成无漂移；公开快照来源可追溯；非法或冲突 Schema、operationId 和映射失败关闭 | 仅 SDK checkout 重建、全部输出比较、快照摘要校验、冲突输入用例 |
| SDK-03 | Admin/App 凭据及实例隔离，Token provider、取消和鉴权拒绝行为符合 §4 | 两用户/两实例隔离测试，浏览器 Admin 拒绝，401/403 无重放，凭据与日志泄漏检查 |
| SDK-04 | URL/query/body/Header、null/缺省、FormData、204、HEAD、文件及重定向按原契约处理 | 每个操作至少一项生成契约用例；关键手工用例覆盖真实序列化与媒体类型 |
| SDK-05 | 错误保留业务字段和请求追踪，网关非 JSON 及协议错误不误判，200 部分失败原样保留 | 实际响应头、错误信封、超时、取消、畸形 JSON 和反馈 success=false 用例 |
| SDK-06 | 安全请求有限重试、幂等键稳定、非幂等写入零自动重放；总预算/Retry-After 生效 | 可计数 HTTP 夹具，覆盖响应丢失、409、429、503、不可重放 body、退避取消 |
| SDK-07 | 页码与游标遍历准确、按需获取、可取消、不无限循环 | 空/末页、has_more、重复游标、过滤保留和多页数据用例 |
| SDK-08 | SSE 帧解析、未知事件、恢复边界、执行/订阅错误和回合/会话生命周期正确 | 字节分片/UTF-8/心跳夹具，断线后用已处理 id 恢复，真实服务 SSE 联调 |
| SDK-09 | 上传按申请→OSS→complete 完成；重放、失败恢复和凭据隔离正确 | 真实隔离对象存储联调，加 PUT 成功后 complete 响应丢失等失败注入；代理上传负向检查 |
| SDK-10 | 发布 tarball 在 Node 22/24 的 ESM/CJS 与三类浏览器可用，类型支持承诺成立 | 从 npm pack 产物安装的独立消费项目；TypeScript 5.5/选定较新版本编译，记录浏览器版本 |
| SDK-11 | 普通与托管运行等关键流程通过，SDK 不代替服务端权限或用户确认；其余操作已分层验证 | 用户 Token→文件→普通会话，以及选择 Agent/版本→托管创建→消息/问答/中断→历史/SSE 恢复→软删除；验证权限撤销、版本固定与准备失败；480 项矩阵区分契约、路由、真实流程层 |
| SDK-12 | 版本、示例、文档和实际包一致；本地、CI、正式发布证据分别记录 | 可编译示例、兼容性差异、包清单、适用门禁与 MR 记录；未执行项不得写通过 |

只持有 SDK checkout 即可完成生成、构建与本地包测试。类型、快照来源/生成漂移、mock、打包消费、浏览器和独立重建各有本地检查入口；CI 按下面的分支矩阵选择测试，不承诺每次运行完整兼容矩阵。服务端仓库的 `make repo-check`、`make architecture-check` 用于该仓库中实际受影响的文档、契约或代码，不能替代 SDK 检查，也不作为纯 SDK 构建的前置条件。跨仓真实路由/集成验证显式记录双方提交或制品版本，不要求开发机固定的目录布局。

测试入口按阶段拆分：`npm run test:mock` 运行单元与 mock 契约测试；`npm run test:integration` 运行[真实环境测试](../guides/manual-integration-testing.md)，二者均使用 Node.js 内置 `node:test`。集成侧保留脱敏 JSON 报告和 finally 清理，并只向原生 reporter 抛出不含原始响应正文的失败信息。`npm test` 顺序调用二者，mock 失败不启动集成，集成失败保留非零退出码。`npm test --` 后的参数只传给集成阶段；必需配置缺失必须报错，不静默跳过。测试仍先要求完成构建。

本地集成在读取配置前，使用 Node 内置 `util.parseEnv` 加载 SDK 仓库根 `.env.local`；仅接收 `QWENWORK_BASE_URL`、`QWENWORK_OPENAPI_API_KEY`、`QWENWORK_TEST_QID`。CLI 优先于进程环境，进程环境优先于本地文件，显式空值不被覆盖。`CI`/`GITLAB_CI` 非空时不访问文件；文件缺失可继续环境变量模式，其他读取错误失败且不输出文件内容。只在集成阶段加载，不影响 mock、SDK 运行时或发布脚本。

`.env.local` 由用户授权在本机保存真实测试配置、设置 `0600` 并受 Git ignore；`.env.example` 仅包含变量名、公开测试入口与空凭据，允许入库。npm 包不包含 `.env` 文件；报告不记录密钥、QID 或本地配置内容。runner 回归测试在隔离目录执行入口，不读取开发者本地配置。该项替代此前仅通过临时环境/标准输入注入的本地操作方式，CI 仍注入环境变量。

CI 使用 Node 24：`develop`/`main` push 安装与构建后执行 `npm test`，成功后按 §10 发布；其他分支 push 和 CR/MR 仅执行 `test:integration`（安装与构建是前置步骤）。普通分支有打开的 MR 时只保留 MR 流水线；MR 不发布，即使目标或来源为 `main`/`develop`。Tag、定时与手动 web 流水线不在本次触发范围。`npm run check` 仍以 `test:mock` 收尾，独立离线重建无需环境凭据。

集成脚本默认运行当前环境可测的完整套件：管理/App 查询、部门幂等、空用户组/分类 CRUD、未来暂停调度任务、文件/产物、普通会话/SSE 及 Managed Agent 配置/策略/版本/会话/事件。原来的部门、文件、会话场景默认纳入两个 CI 测试 job，无需额外参数；手动 `--smoke` 保留原轻量范围，旧 `--department-crud`/`--app-flow` 参数兼容。默认本地和 CI 都要求 QID，只有本地 `--smoke` 可省略；`--qid` 优先于环境变量。默认完整测试会产生独立资源和模型用量，写前记录唯一标识、创建后记录 ID、finally 清理并回读；清理失败/PENDING 阻断发布。组织配置与现有用户权限不变，详情见[集成指南](../guides/manual-integration-testing.md)。

每轮报告分别提供场景汇总与全部 480 项 operation 的实际证据清单，包含 PASS/FAIL/NEGATIVE_ONLY/SKIP/NOT_RUN；负向验证不能替代成功路径，失败和未覆盖项不从分母排除。响应校验覆盖声明状态、顶层必需字段和基础类型，兼容 3.0 nullable/3.1 null；关键业务另做生命周期断言，不宣称递归 Schema 验证。报告保存五个集成模块的合并摘要（含托管场景，不含 `.env.local` 或专用夹具内容），不记录本地文件内容或运行凭据；部署版本未知时明确标注 unknown。用户确认暂无隔离组织或第二用户，本轮仅验收当前身份可测范围，其他夹具、外部身份及跨组织验收保持待办。

2026-11-17 曾按当时环境状态跳过四个 Agent/Environment 目录；历史报告保留。2026-11-26 已移除撤下的 Environment 用例，并恢复两个 Agent 目录的实际请求；不再保留固定部署 skip。Managed 集成模块为 32 项公开操作提供可执行用例，25 项使用本轮独立资源，7 项治理/连接器操作需通过 `--managed-fixtures FILE` 提供显式专用夹具；`--managed-only` 可单独运行。缺少夹具或创建前置失败时，后续用例原生 SKIP 并记录原因，HTTP/网络/鉴权或业务失败仍为 FAIL 并阻断发布。当前 stable 实测 2 PASS / 7 FAIL / 25 SKIP，未创建业务资源；详见[实测记录](../reports/2026-11-26-managed-agent-integration-validation.md)。动态详情缺少真实快照、安装或投稿夹具时同样记录 SKIP；未选择的操作保持 NOT_RUN，当前 480 项分母不缩减。

CI 手工输入包括测试密钥 `QWENWORK_OPENAPI_API_KEY`、发布密钥 `NPM_TOKEN`、测试用户标识 `QWENWORK_TEST_QID` 和可选的 `QWENWORK_BASE_URL` 覆盖。测试密钥和 QID 需对受信任的普通分支/MR 可用，发布密钥限定受保护分支及 `npmjs` 环境。配置使用 Variable 类型并关闭值展开，密钥使用日志遮蔽；QID 无默认值。逐项设置、脚本内部变量、预定义上下文与缺配置排查统一见 [CI 环境变量与密钥清单](../guides/ci-and-publishing.md#ci-环境变量与密钥清单)，不手工伪造 GitLab 的分支保护或提交信息。

CI 配置验收包含触发矩阵、失败时不发布、版本碰撞/稳定版递增、registry 与 tag、旧提交阻断及发布配置清理。使用隔离 mock 验证发布命令不会构成 npm 发布证据；首次远程流水线、真实凭据与 registry 制品另行记录。

所有正式范围内的操作都须有真实路由/序列化层的适配验证；领域依赖可在隔离夹具中替换，但不能将其描述为真实环境验收。SDK-08/09/11 指定的核心流程必须取得受控开发环境证据。环境不可用时明确记录未验证并阻塞 SDK 发布，不通过减少覆盖分母宣称完成。

## 12. 参考设计

以下来源用于 API 使用体验与生成工具设计参考，查阅于 2026-11-16；本 SDK 的权限、业务状态和重试资格以 `qwenwork-enterprise` 的已确认公开契约为准。

- [OpenAI SDK 用法](https://developers.openai.com/api/docs/libraries)：资源化客户端调用。
- [Anthropic TypeScript SDK](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/typescript)：类型、异步流、分页与原始响应访问。
- [Hey API SDK 插件](https://heyapi.dev/docs/openapi/typescript/plugins/sdk)：类型化操作生成与客户端组织。
- [Hey API 安装与版本固定说明](https://heyapi.dev/docs/openapi/typescript/get-started)：实施时固定精确工具版本。
