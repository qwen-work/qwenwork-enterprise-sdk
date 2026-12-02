# Managed Agent SDK 集成用例补齐与实测

日期：2026-11-26。用例分为 mock 和真实集成环境两类；本报告不把平台既有验收或 mock 结果当作 SDK 真实调用通过。

## 用例范围

`scripts/integration-managed-agents.mjs` 已纳入默认完整集成套件，`--managed-only` 可单独执行。32 个 Managed operation 均有可执行用例：25 项使用本轮创建的 Agent/禁用策略/会话，7 项发布治理与固定连接器授权通过显式专用夹具启用。另有普通 `agent_id` 创建验证。覆盖版本固定与冲突、元数据合并/删除、分页、消息/SSE 检查点恢复、问题回答、中断、软删除与归档。

`test/integration-managed-agents.test.mjs` 使用合成状态测试上述执行路径、创建响应丢失后的恢复、保留原始失败、仅清理本轮资源，以及清理失败保持 PENDING。`test/integration-runner.test.mjs` 验证套件入口和真实 404 不被跳过。这些均属于 mock。

最终 `npm run check` 通过生成一致性、类型检查、构建和 **443 项 mock 测试**，0 失败/跳过；格式检查通过。新增 8 组场景 mock 和 2 组 runner 回归。日志为 `.cache/agent-build/tasks/sdk/managed-integration-final-check.log`。

## 当前环境实测

命令：`npm run test:integration -- --managed-only`。

- 环境：`https://stable.dev-vpc.qwenwork.cn`；Node 22.22.0，单 worker，自动重试 0，部署版本 unknown。
- 契约：`demo/managed-agents-employee-web@5bf6e31932fb39e41c0b0df5a241e31ab6fc57ad`；当前 SDK 工作区有未提交变更。
- runId：`integration-2026-11-26T08-46-23-237Z-7589a1a7`。
- 场景：**2 PASS / 7 FAIL / 25 SKIP**，退出码 **1**。组织查询和测试用户 Token 签发通过；没有 Managed 成功路径证据。
- 341 项 operation：2 PASS / 7 FAIL / 25 SKIP / 307 NOT_RUN，负向验证 0。307 项未执行源于本次只选择 Managed 套件。
- 没有创建 Agent、策略、会话或外部连接；清理 NOT_NEEDED。

| 失败入口 | 实际结果 |
| --- | --- |
| Admin Agent 目录、配置候选、使用权策略、发布申请目录 | 全部 404，`authn_openapi_not_enabled` |
| App 旧 Agent 目录、新兼容 Agent 目录、兼容 Session 目录 | 全部 404 |

其余 25 项因创建前置条件未完成或未提供专用夹具而 SKIP，没有伪装为成功。需要支持固定契约的可访问环境与授权测试身份，才能继续真实业务验收。当前失败不证明服务端分支没有接口，只证明当前 stable 地址/应用访问条件未能调用这些路由。

原始脱敏 JSON 位于仓库 `.cache/agent-build/tasks/sdk-integration/integration-2026-11-26T08-46-23-237Z-7589a1a7/report.json`，日志在 `.cache/agent-build/tasks/sdk/managed-live.log`。报告记录请求 ID 和五模块 runner SHA-256 `ad0ce450c368b19ed73d31ff5aeff96faeff5d25ec5f7aaba7c3e704218b5962`；不包含 Key、Token、QID 或业务正文。后续运行创建新的 runId，不覆盖这轮失败。

## 最终代码复验

最终 runner 在构建完成后串行复验，runId `integration-2026-11-26T08-51-21-628Z-99d5f271`，结果仍为 **2 PASS / 7 FAIL / 25 SKIP**，9 个实际请求，未创建业务资源。JSON 位于 `.cache/agent-build/tasks/sdk-integration/integration-2026-11-26T08-51-21-628Z-99d5f271/report.json`，日志为 `.cache/agent-build/tasks/sdk/managed-live-recheck.log`。五模块摘要 `8363d141d20d28af66cd5ef837419fcf62494fc31773cf6fabc6540c4ff6225d` 已核对与当前代码一致。

中间一次启动与构建并行，因 `dist/esm/admin/index.js` 尚未生成而在发请求前退出，没有产生环境报告；该本地启动错误记录在 `.cache/agent-build/tasks/sdk/managed-live-final.log`，不计入上述环境场景。

运行方式和夹具约束见[集成指南](../guides/manual-integration-testing.md)。2026-11-17 的 339 项历史报告保持原样。
