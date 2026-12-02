# TypeScript SDK 集成环境验证 — 2026-11-17

- 结果：**34 个场景中 30 PASS、4 FAIL；不是完整发布通过**。
- 环境：用户明确指定的 `https://stable.dev-vpc.qwenwork.cn`。
- 时间：2026-11-17 14:13:38–14:14:11，Asia/Shanghai。
- SDK：`779aaf46621cd9c85622a662a94ab7a9c454ef09`，任务分支 `codex/sdk-integration-validation` 的本地工作区；Node 22.22.0，实际构建的 ESM 客户端。
- 契约：`2bdd142e963cf4a5ef2491c71c808de2e423ce55`；**目标部署提交/制品版本未知**。
- 原始脱敏证据：[JSON 报告](2026-11-17-integration-validation.json)，SHA-256 `7211abc177c2324c07f46f11b8f51cac4fedd26085a31c8ee1308e1b28c0778d`。
- 复跑：[手动验证指南](../guides/manual-integration-testing.md)。真实联调不进入 CI。

## 已验证

| 范围 | 实际结果 |
| --- | --- |
| 管理读取 | 组织、用户、部门、席位、额度、系统/自定义模型、技能、连接器、专家套件成功；用户 page_size=1 跨两页迭代，无重复；空搜索正常 |
| 管理写入与错误 | 唯一测试部门创建 201，同键同内容返回同一 ID，异内容 409 且无重试；更新回读、删除 204 与消失确认通过；无效 key 401 且无重试 |
| APP 身份 | 用户指定 QID 换取 Token 200，用户会话列表与网盘额度读取通过；未自动选择其他用户 |
| 文件 | 40 字节文本经申请→真实 OSS PUT→complete 登记；按文件 ID 执行 HEAD、读取元数据、下载并逐字节比较；OSS PUT/GET 均为 200，未携带业务凭据或 Cookie |
| 普通会话 | 附件会话创建 202；SSE 收到 22 帧，包含 session_status/session_event；prompt_response 属于创建时的 first_turn_id |
| 回合与恢复入口 | 两次有界回读后状态 completed、有结束时间且最终回复含文件中的随机标记；回合列表成功；Last-Event-ID 新订阅 200 并收到状态帧后关闭 |
| 清理 | 本轮一个部门、一个文件、一个会话全部清理并回读确认；用户和 key 保留 |

共发送 44 次 API 请求，涉及 30 个不同 operation，其中 26 个进入成功流程、4 个返回 404；另有 2 次 OSS 请求。场景 PASS 数量不是已验收接口数量；剩余 **309 个 operation 未在本轮调用**。续接检查只证明服务端接受该边界并建立订阅，未制造断线、缺帧或重放压力，不宣称 exactly-once。

## 四项环境失败

| SDK 方法 | 返回 | request ID |
| --- | --- | --- |
| `admin.managedAgents.list` | 404，`authn_openapi_not_enabled` | `0414dab3-67ff-4105-86e7-c6bc9ca9a65e` |
| `admin.managedEnvironments.list` | 404，`authn_openapi_not_enabled` | `bdedd0d0-79d5-430d-bce3-dfdc3423ad9b` |
| `app.aiAssets.agents.list` | 404 | `3e1159c2-72f6-4b3c-8946-b330c401c26f` |
| `app.aiAssets.environments.list` | 404 | `9b2d9b2d-c229-41e7-9f64-e5a9ba84e9b6` |

在同一个 key/用户的其他接口成功时，这四个托管目录入口不可用。SDK 按固定契约发送原路径并保留服务端错误。已检查 IAM 源码：`authn_openapi_not_enabled` 用于不可用或未登记的 OpenAPI 入口；仅凭响应不能确定目标环境的版本、路由登记或配置是哪一项缺失。本次没有部署服务、修改开关、换路径或扩大权限。托管选择、预检、授权、创建和执行保持未验证，待该环境具备对应入口后复测。

## 首次失败与修正

1. 最初指定的 UAT 域名 `agent-uat.vpc.qwenwork.cn` 在本机 Node/curl 都解析失败（ENOTFOUND），未获得 HTTP 响应。用户随后指定 stable 入口；原记录保留。
2. 原上传示例和夹具用了 `docs/a.txt` 等相对路径。真实创建返回 `400 / INVALID_ARGUMENT`；核对 Barn `internal/modules/files/personal/direct_upload.go` 确认必须是以 `/` 开头的文件路径。已修正文档、夹具与手动测试输入；SDK 运行时不静默改写路径。复测完成了真实 OSS 字节闭环。
3. 首次文本会话收到 prompt_response 后立即读取 turn，`ended_at` 尚未就绪。手动验证增加最多 15 秒观察窗口，仍要求结束时间、无业务错误和最终回复标记；复测第二次读取即满足。SDK 不增加自动业务轮询或重放。

历史 runId 和原始 JSON 保留在 `.cache/agent-build/tasks/sdk-integration/`：

| runId | 结果与范围 |
| --- | --- |
| `integration-2026-11-17T06-05-39-874Z-b7f45398` | UAT DNS 失败，0 PASS / 1 FAIL |
| `integration-2026-11-17T06-06-50-544Z-b24ef9e0` | stable 管理读取，13 PASS / 2 FAIL |
| `integration-2026-11-17T06-07-27-470Z-68b10785` | 加入部门 CRUD，18 PASS / 2 FAIL，清理通过 |
| `integration-2026-11-17T06-08-18-108Z-935970fe` | 加入用户 Token/APP 读取，16 PASS / 4 FAIL |
| `integration-2026-11-17T06-11-08-503Z-7ae4b359` | 首次文件/会话尝试，25 PASS / 6 FAIL，清理通过 |
| `integration-2026-11-17T06-13-38-349Z-ef5e06b1` | 本报告复测，30 PASS / 4 FAIL，清理通过 |

本轮没有覆盖真实浏览器 CORS、两用户/跨组织拒绝、409 版本冲突、OSS 丢响应注入、multipart、计划与连接器完整生命周期、托管执行或所有 owner 路由。生成覆盖矩阵仍是固定契约与 mock 基线；真实环境证据以本报告及 JSON 为补充，不把未跑项改为 PASS。未运行远程 CI、MR 或 npm 发布。

修改后本地回归：Node 22.22.0 / 24.4.1 各 386 tests、TypeScript 5.5.4 / 5.9.3、tarball ESM/CJS 消费、Chromium / Firefox / WebKit mock、格式与文档链接均通过；真实命令的 CI 拒绝检查、报告摘要和清理复核通过。CI 配置、SDK 运行时、契约和锁文件未修改；没有把本次集成环境结果接入 CI。
