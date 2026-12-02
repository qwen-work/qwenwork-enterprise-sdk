# Managed Agent SDK 在 stable 的复验

2026-12-02，`stable.dev-vpc.qwenwork.cn`，Node 22.22.0。测试入口为 `npm run test:integration -- --managed-only`。**32 个托管操作中，25 个已成功调用，7 个已验证预期的拒绝响应。** 普通会话的 `sessions.create({ agent_id })` 单独计数。

最终运行 `integration-2026-12-02T01-27-07-856Z-6a1e5b84` 使用默认参数，**54 个场景通过，0 个失败，7 个缺少专用夹具的成功场景跳过，退出码为 0**。全部 341 项清单中，包含辅助调用在内有 32 项成功、7 项仅有负向证据、302 项未运行。[本地脱敏报告](../../.cache/agent-build/tasks/sdk-integration/integration-2026-12-02T01-27-07-856Z-6a1e5b84/report.json)

## 环境结果

| 场景 | 实测 |
| --- | --- |
| Admin Agent 与策略 | Agent 的创建、详情、更新、版本、归档，使用权策略的创建、幂等重放、启用、删除以及发布申请查询通过 |
| App 目录 | 两套 Agent 目录和详情、预检、托管会话列表通过 |
| 发布治理 | 以本轮未发布的 Agent 提交下线和回滚均返回 409。拒绝不存在的申请返回 404。三项均为 `managed_agent_state_conflict` |
| 固定版本连接器 | 使用本轮 Agent 清单以外的连接器，查询、发起、完成均返回 404 `managed_manifest_invalid`。取消不存在的授权尝试返回 412 `connector_authorization_conflict` |
| 会话执行 | 员工获得 Web 模型授权后，空会话创建并固定 V1，更新 Agent 到 V2 后仍可回读原快照。元数据合并、消息发送、SSE 回复、断点续读、持久化事件分页、交互提问回答和中断通过 |
| 普通会话入口 | `sessions.create({ agent_id })` 返回 202 和首轮 ID。约 16 秒后首轮为 `completed`，最终回复包含验收标记 `SDK_NATIVE_OK`。创建与首轮详情的请求 ID 为 `d2d1b704-1f92-4c45-939a-da8168b46ee9`、`dfaac5b5-4bec-4bc1-ad4f-db59e800b21a` |
| 专用资源 | Admin 目录中 27 个 Agent，没有 `sdk_integration_fixture` 标记。员工可见的 20 个 Agent 均未列出 MCP 连接器。本次未提供专用的 Console 已发布 Agent 或外部授权测试账号，七项治理与连接器的成功路径待验 |
| 清理 | 最终一轮的 3 个托管会话、1 个原生会话及 1 条临时策略已删除，1 个测试 Agent 已归档。4 份夹具记录均为 PASS |

## 同一成员的两个模型目录

已用 Admin OpenAPI 核对测试 QID、成员姓名和组织，和控制台截图一致。成员状态为 active，已分配席位。补充网页端授权前，9 个模型策略组中只有「默认开放策略组」启用，其 `surfaces`、`model_targets.official`、`model_targets.custom` 均只包含 `qwenwork_pc`，没有单模型覆盖规则。

Admin 的 Agent 候选接口返回 17 个模型。使用同一个 App Token，通过 SDK 带中文语言头和直接 HTTP 不带语言头分别查询会话模型，均为 HTTP 200，`items` 长度为 0。两次请求 ID 分别为 `fb466fd9-6abb-4e4e-a75f-85235937b3c4` 和 `7fe42b98-1af2-428b-a0e7-df181716e496`。空托管会话创建的请求 ID 为 `6ec7db84-e04a-4914-aaa4-546ef5a59c4a`。

控制台命中验证默认选择桌面端。Session 查询调用模型服务的 Web 目录，模型服务按 `qwenwork_web` 过滤员工的可用模型；执行时再次校验调用权限。可在命中验证中选择「网页端」并查询同一成员。继续会话验收需要至少一个同时出现在 Admin Agent 候选与该成员 Web 目录中的可执行模型。[控制台端选择](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/5a99a8752751f4bc42f71ceaf45bf2127bf236b8/packages/qwep-console-web/src/pages/policy-groups/probe-dialog.tsx) · [模型服务 Web 目录实现](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/5a99a8752751f4bc42f71ceaf45bf2127bf236b8/packages/qwenwork-model-service/internal/enterprise/modelcontrol/modes.go)

补充授权后，以新签发的 Token 查询得到 15 个 Web 模型，均在 17 个 Admin 候选中，含已启用的官方 `qwen3.8-flash`。请求 ID 为 `da3fad35-fc2c-46f9-8a6d-e45fcca4d2e5`。先前受模型权限限制的一轮记录了 35 个通过、4 个失败和 13 个跳过的场景。[授权前报告](../../.cache/agent-build/tasks/sdk-integration/integration-2026-12-02T01-10-22-258Z-7debf00e/report.json)

## 运行时与用例修正

冷启动期间，服务端会返回 503 并明确确认消息尚未派发。集成用例仅针对这条固定拒绝原因限时等待，再次发送。官方 Qwen3.8-Flash 复验保留了三次 503 及随后的 200，之后完整收到模型回复和 SSE 检查点。首次诊断中断了一个持续收到空心跳的旧测试进程，两个自建会话已删除，策略已删除，Agent 已归档。现有 SSE 用例有独立的总截止时间。[冷启动复验](../../.cache/agent-build/tasks/sdk-integration/integration-2026-12-02T01-20-20-885Z-21c36f37/report.json) · [原运行清理回执](../../.cache/agent-build/tasks/sdk-integration/integration-2026-12-02T01-15-02-051Z-97410263/recovery.json)

普通 `agent_id` 入口在中断场景后曾遇到 `409 CONCURRENT_OPERATION`。服务端的固定原因为同一用户还有会话初始化持有启动锁。随后将普通入口独立运行，验证其首轮回复后回收会话。各个托管会话场景也分别释放资源，避免相邻场景干扰。[启动锁实现](https://gitlab-qw-enterprise.aliyun-inc.com/qwenwork/qwenwork-enterprise/-/blob/5a99a8752751f4bc42f71ceaf45bf2127bf236b8/packages/qwenwork-session-mgmt/internal/application/commands/create_session_steps_check_warden_quota.go)

## 契约与本地验证

同步服务端远程 `demo/managed-agents-employee-web@3108225c5404` 和 `main@5a99a8752751` 后，SDK 以 main 的七份固定输入重新生成。Managed 操作仍为 15 个 Admin 和 17 个 App。创建响应的状态为 `idle | running`，后续生命周期响应额外支持 `rescheduling | terminated`。固定 Agent 版本的四个连接器方法接受 `org` 来源。模型列表支持 `Accept-Language` 并兼容单参数请求选项。[契约清单](../../openapi/manifest.json)

生成一致性、构建、TypeScript 5.5.4 和 5.9.3、450 项 mock、ESM/CJS 包消费、Chromium、Firefox、WebKit 及离线独立构建通过。真实环境首次复测时四个 Admin 探测返回 403，扩大 API 授权后均已通过。历史未上线的记录保留原结果。[11 月 26 日记录](2026-11-26-managed-agent-integration-validation.md)
