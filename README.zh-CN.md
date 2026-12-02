# qwenwork-enterprise-sdk

QwenWork Enterprise 的 TypeScript SDK：管理客户端 211 个操作、APP 客户端 130 个 HTTP/SSE 操作。提供实例隔离的认证、类型化资源方法、分页、SSE 和单文件 OSS 直传辅助。

当前契约固定在 2026-12-02 核验的服务端 `main@5a99a8752751`。GitHub Actions 在 main 发布 `@dev`，通过 GitHub Release 发布 beta、rc 或 latest。[实施与验收记录](docs/plans/2026-11-16-typescript-sdk-plan.md)

## 安装与入口

对应 CI 发布成功后，可在消费项目中安装：

```sh
npm install qwenwork-enterprise-sdk@latest
# 开发通道：
npm install qwenwork-enterprise-sdk@dev
```

发布前也可从本地 checkout 构建并评审：

```sh
# 在 SDK 工程内
npm ci
npm run build
npm pack
# 在消费项目内，安装上一条命令生成的本地 tarball
npm install /path/to/qwenwork-enterprise-sdk-0.1.0-dev.0.tgz
```

支持 Node 22/24、TypeScript 5.5+，发布格式为 ESM、CommonJS 和类型声明。APP 入口可用于现代浏览器；Admin 在浏览器和 Web Worker 中拒绝构造。构建生成器需要 Node 22.18+。

```ts
import { QwenWorkAdmin } from 'qwenwork-enterprise-sdk/admin';
import { QwenWorkApp } from 'qwenwork-enterprise-sdk/app';

const admin = new QwenWorkAdmin({ baseURL: 'https://your-api.example', apiKey: 'server-api-key' });
const page = await admin.users.list({ page: 1, page_size: 20 });

const app = new QwenWorkApp({ baseURL: 'https://your-api.example', accessToken: 'user-access-token' });
const session = await app.sessions.create({ initial_prompt: { text: '总结上传的资料' } });
```

`baseURL` 是 HTTPS origin，不含 API 路径、query 或凭据；本地 loopback 允许 HTTP。API Key 只用于服务端管理客户端。APP 也可提供 `tokenProvider: async ({ signal }) => token`，与 `accessToken` 互斥；SDK 不自动申请、刷新 Token 或在 401/403 后换用户。

参数字段保持服务端 wire 名称。路径参数按 URL 中的顺序传入，然后传参数对象、请求选项；同时存在 body/query/业务 Header 时使用 `{ body, query, headers }`。只有 Header 的操作直接接收 Header 对象。全部方法见[生成映射](openapi/resources.json)与编辑器类型提示，分页策略见[生成覆盖表](src/generated/coverage.json)。

## 请求、错误与分页

```ts
const request = app.sessions.list({ limit: 20 });
const { data, response, requestId } = await request.withResponse();
// 再次 await request 复用同一次请求；JSON response 正文已经消费。
for await (const user of admin.users.iterate({ page_size: 50 })) {
  // 每次消费才获取下一页，提前 break 不预取。
  void user;
}
```

默认总请求预算 30 秒，最多重试 2 次；可通过客户端配置或每次调用的最后一个 options 覆盖。可传 `signal`、`timeout`、`maxRetries`、`requestId`。必需幂等键的方法在类型和运行时均要求 `idempotencyKey`；不支持该 Header 的方法拒绝它。只有已确认安全的读取/查询 POST、带稳定键的写入和直传 complete 自动重试；非幂等写入、401/403、业务 409 不自动重放。3 个内置连接器操作的幂等元数据冲突尚待上游修复，当前要求键但不自动重试。

从根入口导入 `APIError`、`AuthenticationError`、`PermissionDeniedError`、`ConflictError`、`RateLimitError`、`APIConnectionError`、`APITimeoutError`、`APIAbortError`、`APIProtocolError`。错误保留 `status/code/details/requestId/headers/body/cause`；默认 message 不包含 Token、完整 URL 或正文。`onRequest` 仅提供操作、路径模板、状态、请求 ID、尝试次数和耗时；回调异常不影响请求。

## SSE 与托管 Agent

```ts
const stream = await app.sessions.events.stream('session-id', { include_status: true }, {
  lastEventId: '71', idleTimeout: 120_000,
});
for await (const frame of stream) {
  if (frame.kind === 'known' && frame.event === 'session_event') {
    // 根据业务规则处理 frame.data；成功处理消息边界后，调用方保存 frame.id。
  }
}
```

SSE id 保持字符串；`prompt_response` 只结束一轮。`done` 正常结束订阅；未知事件保留在 `UnknownEvent` 分支。订阅 error 和提前 EOF 会抛错，SDK 不自动重连、重发 Prompt 或重建会话。`close()`、break 或 signal 只释放本地订阅，不取消服务端任务。默认流空闲超时 120 秒。

企业智能体使用用户 Access Token，SDK 自动发送入口所需的协议版本头。`baseURL` 仍是企业 API origin。

```ts
const agents = await app.managedAgents.list({ limit: 20 });
const agent = agents.data?.[0];
if (!agent) throw new Error('没有可用的智能体');
const session = await app.managedSessions.create({
  agent: { type: 'agent', id: agent.id, version: agent.version },
  initial_events: [{ type: 'user.message', content: [{ type: 'text', text: '总结本周进展' }] }],
});
// initial_events 已提交首轮任务；后续消息才调用 events.send。
await app.managedSessions.events.send(session.id, {
  events: [{ type: 'user.message', content: [{ type: 'text', text: '再列出风险' }] }],
});
```

| 能力 | SDK 方法 |
| --- | --- |
| 管理配置、版本、归档、使用权策略 | `admin.managedAgents`、`admin.managedAgents.versions`、`admin.managedAgentPolicies` |
| 发布申请查询和审批 | `admin.managedAgentReleaseRequests.list/iterate`、`admin.managedAgents.releaseRequests.decisions.create` |
| 下线与回滚申请 | `admin.managedAgents.offlineRequests.create`、`admin.managedAgents.rollbackRequests.create`（需幂等键） |
| 员工可用 Agent 查询 | `app.managedAgents.list/iterate/retrieve` |
| 智能体会话 | `app.managedSessions.create/list/iterate/retrieve/update/delete` |
| 消息、中断、问答 | `app.managedSessions.events.send`：`user.message`、`user.interrupt`、`user.custom_tool_result` |
| 事件历史与订阅 | `app.managedSessions.events.list/iterate/stream` |

智能体 SSE 的 `frame.data.id` 是事件 ID；恢复位置使用 `stream.lastEventId`，它来自独立的 `id` 检查点帧。处理完事件再继续迭代，保存检查点并按事件 ID 去重。重连通过 `{ lastEventId }` 或 query `{ page }` 显式发起，二者同时提供时 page 优先。正常 EOF 只表示订阅关闭，不等于任务成功；无 `done` 要求。`session.error` 作为任务事件返回，订阅 `error` 抛 `StreamError`。详见[可编译的创建、续聊、问答和重连示例](examples/managed-agent.ts)。

迁移旧 SDK：普通入口改用 `app.sessions.create({ agent_id, initial_prompt })`；旧 `managed_agent` 与 Environment 管理/查询已从上游撤下。运行配置由服务端默认获取；固定版本使用新入口的 `agent.version`。原 `aiAssets.agents` 查询、预检和固定 Agent 连接器授权封装继续保留，但不是新创建接口的必需参数流程。创建、更新、发送事件和删除不会自动重试；删除为软删除，当前不提供归档、多事件批量、任意工具结果或 token 增量流。仅封装分支公开能力，Console 的发布提交/撤回不会被映射为不存在的 OpenAPI。

## 文件上传

```ts
const file = await app.drive.uploadFile({
  file: new Blob(['hello'], { type: 'text/plain' }), path: '/docs/hello.txt',
}, { idempotencyKey: 'one-stable-key-per-upload', timeout: 120_000 });
```

流程为申请 single 上传→独立无业务凭据的 HTTPS PUT→complete→返回登记文件。总预算覆盖三步；PUT 不自动重试、不跟随跳转、不自动删除或换键重建。`UploadError` 包含阶段、已知上传 session ID 和 cause。原始 multipart 直传接口保留；辅助方法不支持文件路径、无限流、自动分片或进度回调。

`path` 是以 `/` 开头的网盘绝对文件路径，例如 `/docs/hello.txt`，不是本地磁盘路径。服务端拒绝相对路径，SDK 不静默改写。

下载/导出返回 `Response`；应消费或取消其 body 以释放资源。声明的分享跳转保留原始响应；Node 可读取 Location，浏览器只得到 `opaqueredirect`，请改用 `app.drive.shares.download.retrieve(...)` 取得公开下载地址。

## 开发与验证

```sh
npm run check                 # 生成漂移、TS 5.5、构建、单元与 341 项 mock 契约
npm run test:mock             # 仅单元/mock；需先运行 npm run build
npm run test:integration      # 仅真实环境；需显式提供入口和凭据
npm test                     # 先 mock，通过后再跑集成环境；mock 失败立即停止
npm run format:check          # 手写源码、测试和脚本格式
npm run typecheck:current     # TS 5.9
npm run test:package          # npm pack 后独立安装，ESM/CJS 与两版 TS 消费
PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/ms-playwright" npx playwright install chromium firefox webkit
npm run test:browser          # 消费刚打的包；本地跨域 HTTP/HTTPS mock
npm run test:standalone       # 只有 SDK 文件的隔离目录内重建
```

普通生成只读本仓快照，无服务端 checkout 或网络 Schema 依赖。显式升级上游时运行：

```sh
npm run sync-openapi -- --source /path/to/qwenwork-enterprise --commit FULL_40_CHAR_SHA
npm run generate
npm run check
```

来源、原文件和投影 SHA-256 见 [manifest](openapi/manifest.json)。4 个托管连接器及 7 个智能体会话操作的 Huma 嵌入参数遗漏使用有依据的[生成输入补正](scripts/normalize-openapi.mjs)，原始快照保持不变；上游修复后生成将要求移除补正。差异、验收和正式发布待办见 [Spec](docs/specs/2026-11-16-typescript-sdk-spec.md) / [Plan](docs/plans/2026-11-16-typescript-sdk-plan.md)。

`npm test` 顺序调用 `test:mock` 和 `test:integration`，二者都使用 Node.js 内置 `node:test`；`npm test --` 后的参数仅传给集成阶段。本地复制 [`.env.example`](.env.example) 为 `.env.local` 并填入授权 Key、QID 和 baseURL，之后直接运行 `npm test`，集成阶段自动读取仓库根的文件，mock 不读取。CLI 优先于环境变量，环境变量优先于本地文件；CI 完全忽略文件，继续注入 `QWENWORK_BASE_URL`、`QWENWORK_OPENAPI_API_KEY`、`QWENWORK_TEST_QID`。本地文件受 Git ignore 且不进入 npm 包；仅本地显式 `--smoke` 可省略 QID。`--qid` 优先于环境变量。缺少必需配置或已启用用例失败会返回非零退出码，不静默跳过整个阶段。两个阶段也可通过各自命令独立执行。

GitHub Actions 为每个 PR 执行 Node 22/24、TS 5.5/5.9、生成漂移、mock、包消费、三种浏览器和真实集成测试；main 需配置 `SDK CI` 必需检查才能强制阻止未通过测试的合并。同样的检查通过后，main push 自动发布 `@dev`（`x.y.z-dev.<时间戳>`）；发布 GitHub Release 时，名称与 Git Tag 必须一致，例如 `release/0.1.0-rc` → `@rc`、`release/0.1.0-beta1` → `@beta1`、`release/0.1.0` → `@latest`，版本取 tag 原值。版本规则与必需变量见 [CI 与发布指南](docs/guides/ci-and-publishing.md)。`npm run ci` 可在本地执行 CI 离线检查；`npm run check` 和独立离线重建仍只依赖 mock。

集成默认覆盖管理与 App 查询、独立资源写入、文件上传、普通会话及 Managed Agent 生命周期。运行 `npm run test:integration -- --managed-only` 检查 32 个托管操作，`--smoke` 运行轻量读取。12 月 2 日补充网页端模型授权后，测试成员可见 15 个 Web 模型。stable 实测 25 个托管操作成功调用，另外 7 个验证了预期的拒绝响应。已收到真实模型回复并验证交互问答、中断和 SSE 断点续读。审批和外部连接器的成功路径需要专用夹具。报告记录全部 341 个操作，失败及清理 PENDING 会阻断发布。[集成指南](docs/guides/manual-integration-testing.md) · [实测记录](docs/reports/2026-12-02-managed-agent-integration-validation.md)

SDK 没有运行时 npm 依赖。发布目标为 `https://registry.npmjs.org/`，访问级别 public，现有 `UNLICENSED` 条款保持不变；名称归属、发布身份和剩余验收仍需独立证据。`prepublishOnly` 拒绝本地发布及错误的分支/版本/tag 组合，CI 统一使用 `npm run publish:ci`；`npm pack` 可正常用于评审。

历史验收（2026-11-17，旧基线）：Node 22.22.0 直接 `npm test` 自动读取 `.env.local`，419 项 mock → 真实集成 158 PASS / 0 FAIL / 9 SKIP，独立资源已清理。[配置验证记录](docs/plans/2026-11-16-typescript-sdk-plan.md)与[旧 339 项覆盖报告](docs/reports/2026-11-17-expanded-integration-validation.md)保留原始证据；这些结果不覆盖本次新增接口。
