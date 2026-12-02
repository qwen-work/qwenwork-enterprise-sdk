# 扩展真实集成验证（2026-11-17）

目标 `https://stable.dev-vpc.qwenwork.cn`，SDK 基线 `f10522a700aeb9be529a8358ac8b743defcc7aed` + 本轮未提交变更；Node v24.4.1，`CI=true npm test` 在本机执行，退出 0。部署版本仍为 unknown，不代表远程 CI 或 npm 发布完成。

- mock：413 PASS；真实场景：167 项，158 PASS / 0 FAIL / 9 SKIP / 0 NOT_RUN。
- operation：156 PASS / 0 FAIL / 0 NEGATIVE_ONLY / 9 SKIP / 174 NOT_RUN，总数 339。
- 请求：207 次业务 HTTP、3 次 OSS；SDK 自动重试为 0。
- 清理：部门、空用户组、三类分类、暂停的未来任务、目录/文件、会话全部 PASS。上传记录为 COMPLETE/CANCELLED；无 PENDING。Token 到期状态、审计/删除历史与模型用量不会被回滚。
- runId：`integration-2026-11-17T09-35-49-003Z-a70eaeac`；[原始脱敏报告](2026-11-17-expanded-integration-validation.json)，SHA-256 `59381017a880c273004af4b38274f7929487f930fae5849f966c7c5975fa2d49`。
- 契约源提交：`2bdd142e963cf4a5ef2491c71c808de2e423ce55`；三个集成模块合并 SHA-256：`73b7cff3fada8eb00aadbe184516de100e0571ed229736e5bbcbb6b58c2392d1`。

默认入口已从 16 个成功的读取场景扩展到上述套件，部门/文件/会话无需手动开启；轻量查询保留 `--smoke`。执行范围与清理流程见[集成指南](../guides/manual-integration-testing.md)。本轮用户确认仅覆盖当前环境可测范围，没有隔离组织/第二用户，未修改现有用户、席位、组织配置或外部账号。

## 本轮跳过

| 用例 | 原因 |
| --- | --- |
| `admin.managedAgents.list` | Managed Agent API is not deployed in the integration environment |
| `admin.managedEnvironments.list` | Managed Environment API is not deployed in the integration environment |
| `admin.analytics.usage.members.dailyTrend.retrieve` | No usage member is available |
| `assets.aiAssets.agents.list` | Managed Agent API is not deployed in the integration environment |
| `assets.aiAssets.environments.list` | Managed Environment API is not deployed in the integration environment |
| `assets.aiAssets.preferences.retrieve` | No installed UUID asset exists for state queries; catalog slugs are not state IDs |
| `assets.aiAssets.connectors.connection.retrieve` | No installed UUID connector exists for connection-state queries |
| `assets.aiAssets.skillSubmissions.retrieve` | No owned submission exists; uploads/reviews need separate fixtures |
| `assets.aiAssets.expertKitSubmissions.retrieve` | No owned submission exists; uploads/reviews need separate fixtures |

表中的 4 个托管目录按既定策略原生 skip + todo://，其余为缺少快照/安装/投稿夹具。跳过时不发送请求，恢复条件满足后运行；运行中实际 404/403/503 不自动 skip。

## 验证与前期失败

- `npm run check`：99 个生成文件无漂移、TypeScript 5.5、构建、413 项 Node 22 mock 通过；Node 24 `npm test` 的同一 413 项 mock 后继续真实套件并整体通过。
- 格式检查、差异空白及文档链接检查另保存在 `.cache/agent-build/tasks/sdk-integration-coverage/`。本轮未重跑浏览器、tarball 或离线重建，SDK 运行时/生成契约/锁文件未改。
- 第一次扩展运行（`integration-2026-11-17T09-26-29-539Z-ec96a547`）131 PASS / 8 FAIL / 4 SKIP。修正了分页混用、幂等参数、会话名长度、nullable 校验和文件 ID/path 操作参数；本轮创建的数据均清理。
- 第二次（`integration-2026-11-17T09-31-28-340Z-362d070b`）156 PASS / 3 FAIL / 8 SKIP：用户日志出现一次 `503 / client_log_upstream_unavailable`（request ID `91c59d8b-597a-4117-9f30-3df9fb9b9e12`）；另两项将市场 slug 误作状态 UUID，已改为从安装列表取 UUID。日志查询限制为一小时；503 仍会失败，不自动重试或跳过。该轮清理全部通过。
- 上述失败报告原样保留于 `.cache/agent-build/tasks/sdk-integration/<runId>/report.json`；不改写[原始 34 场景历史报告](2026-11-17-integration-validation.md)。

文件更新观察：固定后端基线的 `personal/app_file_ids.go#renameFileByID` 只接受 filename，path 分支支持 metadata。测试分别按两条路径验收，未修改 SDK 的公开 Schema；file_id + metadata 的边界仍应由上游契约明确。

## 339 项实际覆盖清单

PASS 表示至少有成功 HTTP 请求且所在场景通过；失败场景内的请求保守记 FAIL。响应验证为顶层字段/类型与业务闭环断言，并非全部递归 Schema 或 owner 路由验收。未覆盖项目仍需隔离身份、外部依赖、可清理业务夹具或后续专门场景，见 [Plan](../plans/2026-11-16-typescript-sdk-plan.md)。

| 来源 | SDK operation | 状态 | 缺口 |
| --- | --- | --- | --- |
| admin | `adminMenuPermissions.list` | PASS |  |
| admin | `adminRoles.list` | PASS |  |
| admin | `adminRoles.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `adminRoles.update` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `adminRoles.delete` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `aiLogs.list` | PASS |  |
| admin | `aiLogs.export.retrieve` | PASS |  |
| admin | `aiLogs.retrieve` | PASS |  |
| admin | `analytics.dashboard.latestDs.retrieve` | PASS |  |
| admin | `analytics.dashboard.overview.retrieve` | PASS |  |
| admin | `analytics.usage.departments.list` | PASS |  |
| admin | `analytics.usage.latestDs.retrieve` | PASS |  |
| admin | `analytics.usage.memberExport.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `analytics.usage.members.list` | PASS |  |
| admin | `analytics.usage.members.dailyTrend.retrieve` | SKIP | No usage member is available |
| admin | `appUserTokens.create` | PASS |  |
| admin | `auditLogs.list` | PASS |  |
| admin | `auditLogs.search.retrieve` | PASS |  |
| admin | `clientAppVersions.list` | PASS |  |
| admin | `clientDownloads.list` | PASS |  |
| admin | `clientFeedback.list` | PASS |  |
| admin | `clientFeedback.read.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `connectorAccessPolicy.retrieve` | PASS |  |
| admin | `connectorAccessPolicy.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `connectorCategories.list` | PASS |  |
| admin | `connectorCategories.create` | PASS |  |
| admin | `connectorCategories.update` | PASS |  |
| admin | `connectorCategories.delete` | PASS |  |
| admin | `connectorPolicies.list` | PASS |  |
| admin | `connectorPolicies.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `connectorPolicies.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `connectorPolicies.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `connectors.list` | PASS |  |
| admin | `connectors.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `connectors.update` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `connectors.delete` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `departments.list` | PASS |  |
| admin | `departments.create` | PASS |  |
| admin | `departments.update` | PASS |  |
| admin | `departments.delete` | PASS |  |
| admin | `directorySync.runs.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `directorySync.runs.retrieve` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `directorySync.sources.list` | PASS |  |
| admin | `directorySync.sources.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `directorySync.sources.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `environmentPackages.list` | PASS |  |
| admin | `environmentPackages.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `environmentPackages.uploads.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `environmentPackages.update` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `environmentPackages.delete` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `environmentPackages.enabled.update` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `environmentVariables.list` | PASS |  |
| admin | `environmentVariables.custom.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `environmentVariables.custom.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `environmentVariables.custom.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `environmentVariables.custom.enabled.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `environmentVariables.system.enabled.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `expertSuiteCategories.list` | PASS |  |
| admin | `expertSuiteCategories.create` | PASS |  |
| admin | `expertSuiteCategories.update` | PASS |  |
| admin | `expertSuiteCategories.delete` | PASS |  |
| admin | `expertSuitePolicies.list` | PASS |  |
| admin | `expertSuitePolicies.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `expertSuitePolicies.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `expertSuitePolicies.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `expertSuiteUploadReviews.list` | PASS |  |
| admin | `expertSuiteUploadReviews.decision` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `expertSuites.list` | PASS |  |
| admin | `expertSuites.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `expertSuites.update` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `expertSuites.delete` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `forceLogoutTasks.list` | PASS |  |
| admin | `forceLogoutTasks.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `forceLogoutTasks.retrieve` | PASS |  |
| admin | `forceLogoutTasks.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `forceLogoutTasks.cancellations.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `forceLogoutTasks.executionUsers.list` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `forceLogoutTasks.executionUsers.export.retrieve` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `hookPolicies.list` | PASS |  |
| admin | `hookPolicies.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `hookPolicies.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `hookPolicies.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `imChannels.list` | PASS |  |
| admin | `imChannels.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `individualQuotaConfigs.list` | PASS |  |
| admin | `individualQuotaConfigs.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `individualQuotaConfigs.retrieve` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `individualQuotaConfigs.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `individualQuotaConfigs.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `joinRequests.list` | PASS |  |
| admin | `joinRequests.decision` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `mailServers.current.retrieve` | PASS |  |
| admin | `mailServers.current.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `mailServers.current.activation.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `mailTemplates.list` | PASS |  |
| admin | `mailTemplates.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `mailTemplates.preview` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `mailTests.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `managedAgentPolicies.list` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedAgentPolicies.create` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedAgentPolicies.update` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedAgentPolicies.delete` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedAgents.list` | SKIP | Managed Agent API is not deployed in the integration environment |
| admin | `managedAgents.create` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedAgents.options.list` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedAgents.retrieve` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedAgents.update` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedAgents.archive` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedAgents.versions.list` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedEnvironmentPolicies.list` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedEnvironmentPolicies.create` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedEnvironmentPolicies.update` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedEnvironmentPolicies.delete` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedEnvironments.list` | SKIP | Managed Environment API is not deployed in the integration environment |
| admin | `managedEnvironments.create` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedEnvironments.retrieve` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedEnvironments.update` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedEnvironments.delete` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `managedEnvironments.archive` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| admin | `meteringPolicy.retrieve` | PASS |  |
| admin | `modelPolicies.list` | PASS |  |
| admin | `modelPolicies.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `modelPolicies.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `modelPolicies.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `models.connectionTests.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `models.custom.list` | PASS |  |
| admin | `models.custom.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `models.custom.retrieve` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `models.custom.update` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `models.custom.delete` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `models.custom.activate` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `models.custom.disable` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `models.system.list` | PASS |  |
| admin | `networkRanges.retrieve` | PASS |  |
| admin | `networkRanges.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `openPlatform.apps.list` | PASS |  |
| admin | `organization.retrieve` | PASS |  |
| admin | `organization.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `organization.accessDomain.retrieve` | PASS |  |
| admin | `personalization.configs.homepage.retrieve` | PASS |  |
| admin | `personalization.configs.homepage.publications` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `personalization.configs.inputPlaceholder.retrieve` | PASS |  |
| admin | `personalization.configs.inputPlaceholder.publications` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `personalization.configs.login.retrieve` | PASS |  |
| admin | `personalization.configs.login.publications` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `personalization.loginBackgroundUploadSessions.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `personalization.policyGroupMatches.retrieve` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `personalization.policyGroups.list` | PASS |  |
| admin | `personalization.policyGroups.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `personalization.policyGroups.retrieve` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `personalization.policyGroups.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `personalization.policyGroups.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `personalization.policyGroups.webPluginBundleUploadSessions.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `policyDeliveryConfigs.list` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `policyDeliveryConfigs.update` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `quotaBalance.retrieve` | PASS |  |
| admin | `quotaPolicies.list` | PASS |  |
| admin | `quotaPolicies.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `quotaPolicies.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `quotaPolicies.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `resolvedUserQuotaQueries.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `resourceUploads.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `resourceUploads.retrieve` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `resourceUploads.complete` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `seatRequests.list` | PASS |  |
| admin | `seatRequests.decision` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `seats.list` | PASS |  |
| admin | `sensitiveWordLibraries.list` | PASS |  |
| admin | `sensitiveWordLibraries.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `sensitiveWordLibraries.test.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `sensitiveWordLibraries.update` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `sensitiveWordLibraries.delete` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `skillCategories.list` | PASS |  |
| admin | `skillCategories.create` | PASS |  |
| admin | `skillCategories.update` | PASS |  |
| admin | `skillCategories.delete` | PASS |  |
| admin | `skillPolicies.list` | PASS |  |
| admin | `skillPolicies.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `skillPolicies.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `skillPolicies.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `skillUploadReviews.list` | PASS |  |
| admin | `skillUploadReviews.decision` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `skills.list` | PASS |  |
| admin | `skills.create` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `skills.update` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `skills.delete` | NOT_RUN | Requires an owned resource, upload/review fixture or configured external provider; see integration guide |
| admin | `trustedDevicePolicies.list` | PASS |  |
| admin | `trustedDevicePolicies.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDevicePolicies.evaluations` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDevicePolicies.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDevicePolicies.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDeviceRequests.list` | PASS |  |
| admin | `trustedDeviceRequests.reviews.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDeviceRequests.inspections` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDeviceRequests.trustedDevices.list` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDevices.list` | PASS |  |
| admin | `trustedDevices.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDevices.batchDeletions.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDevices.export.retrieve` | PASS |  |
| admin | `trustedDevices.importTemplate.retrieve` | PASS |  |
| admin | `trustedDevices.imports.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDevices.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `trustedDevices.trustedState.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `userGroups.list` | PASS |  |
| admin | `userGroups.create` | PASS |  |
| admin | `userGroups.update` | PASS |  |
| admin | `userGroups.delete` | PASS |  |
| admin | `userLogs.list` | PASS |  |
| admin | `userLogs.export.retrieve` | PASS |  |
| admin | `userLogs.retrieve` | PASS |  |
| admin | `users.list` | PASS |  |
| admin | `users.create` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `users.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `users.delete` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `users.activate` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `users.seat.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| admin | `users.status.update` | NOT_RUN | Requires an isolated organization, owned users/devices or configured workflow; existing organization state is not mutated |
| sessions | `sessions.list` | PASS |  |
| sessions | `sessions.create` | PASS |  |
| sessions | `sessions.pinned.list` | PASS |  |
| sessions | `sessions.recent.list` | PASS |  |
| sessions | `sessions.sandboxes.retrieve` | NOT_RUN | Requires an interactive question, queued prompt, sandbox or feedback fixture |
| sessions | `sessions.modes.list` | PASS |  |
| sessions | `sessions.voiceInput.polish` | NOT_RUN | Requires an interactive question, queued prompt, sandbox or feedback fixture |
| sessions | `sessions.retrieve` | PASS |  |
| sessions | `sessions.update` | PASS |  |
| sessions | `sessions.delete` | PASS |  |
| sessions | `sessions.cancel` | NOT_RUN | Requires an interactive question, queued prompt, sandbox or feedback fixture |
| sessions | `sessions.children.list` | PASS |  |
| sessions | `sessions.events.list` | PASS |  |
| sessions | `sessions.events.stream` | PASS |  |
| sessions | `sessions.feedbackLogs.create` | NOT_RUN | Requires an interactive question, queued prompt, sandbox or feedback fixture |
| sessions | `sessions.output.retrieve` | PASS |  |
| sessions | `sessions.pin` | PASS |  |
| sessions | `sessions.prompts.create` | NOT_RUN | Requires an interactive question, queued prompt, sandbox or feedback fixture |
| sessions | `sessions.promptQueue.list` | PASS |  |
| sessions | `sessions.promptQueue.update` | NOT_RUN | Requires an interactive question, queued prompt, sandbox or feedback fixture |
| sessions | `sessions.promptQueue.delete` | NOT_RUN | Requires an interactive question, queued prompt, sandbox or feedback fixture |
| sessions | `sessions.questions.respond` | NOT_RUN | Requires an interactive question, queued prompt, sandbox or feedback fixture |
| sessions | `sessions.turns.list` | PASS |  |
| sessions | `sessions.turns.retrieve` | PASS |  |
| scheduler | `scheduler.executions.list` | PASS |  |
| scheduler | `scheduler.executions.rerun` | NOT_RUN | Requires a completed scheduled execution; this suite only creates a paused future task |
| scheduler | `scheduler.sessionGroups.list` | PASS |  |
| scheduler | `scheduler.sessionGroups.delete` | NOT_RUN | Requires a completed scheduled execution; this suite only creates a paused future task |
| scheduler | `scheduler.sessionGroups.sessions.list` | PASS |  |
| scheduler | `scheduler.tasks.list` | PASS |  |
| scheduler | `scheduler.tasks.create` | PASS |  |
| scheduler | `scheduler.tasks.retrieve` | PASS |  |
| scheduler | `scheduler.tasks.update` | PASS |  |
| scheduler | `scheduler.tasks.delete` | PASS |  |
| scheduler | `scheduler.tasks.executions.list` | PASS |  |
| scheduler | `scheduler.tasks.pause` | PASS |  |
| scheduler | `scheduler.tasks.resume` | PASS |  |
| scheduler | `scheduler.tasks.runOnce` | NOT_RUN | Requires a completed scheduled execution; this suite only creates a paused future task |
| scheduler | `scheduler.tasks.sessions.list` | PASS |  |
| assets | `aiAssets.agentAuthorizations.versions.connectors.authorizationAttempts.delete` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| assets | `aiAssets.agentAuthorizations.versions.connectors.authorizationAttempts.complete` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| assets | `aiAssets.agentAuthorizations.versions.connectors.connectSessions.create` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| assets | `aiAssets.agentAuthorizations.versions.connectors.connection.retrieve` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| assets | `aiAssets.agents.list` | SKIP | Managed Agent API is not deployed in the integration environment |
| assets | `aiAssets.agents.preflight` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| assets | `aiAssets.agents.retrieve` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| assets | `aiAssets.builtinConnectors.list` | PASS |  |
| assets | `aiAssets.builtinConnectors.retrieve` | PASS |  |
| assets | `aiAssets.builtinConnectors.configuration.create` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.builtinConnectors.installations.create` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.builtinConnectors.installations.delete` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.connectors.list` | PASS |  |
| assets | `aiAssets.connectors.retrieve` | PASS |  |
| assets | `aiAssets.connectors.authorizationAttempts.delete` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.connectors.authorizationAttempts.complete` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.connectors.connectSessions.create` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.connectors.connection.retrieve` | SKIP | No installed UUID connector exists for connection-state queries |
| assets | `aiAssets.connectors.connection.delete` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.environments.list` | SKIP | Managed Environment API is not deployed in the integration environment |
| assets | `aiAssets.environments.retrieve` | NOT_RUN | Managed APIs await deployment; managed authorization/execution requires deployed fixtures |
| assets | `aiAssets.expertKitSubmissions.list` | PASS |  |
| assets | `aiAssets.expertKitSubmissions.create` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.expertKitSubmissions.uploadCredentials.create` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.expertKitSubmissions.retrieve` | SKIP | No owned submission exists; uploads/reviews need separate fixtures |
| assets | `aiAssets.expertKitSubmissions.cancel` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.expertKits.list` | PASS |  |
| assets | `aiAssets.expertKits.retrieve` | PASS |  |
| assets | `aiAssets.installations.list` | PASS |  |
| assets | `aiAssets.installations.create` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.installations.delete` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.preferences.retrieve` | SKIP | No installed UUID asset exists for state queries; catalog slugs are not state IDs |
| assets | `aiAssets.preferences.update` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.skillSubmissions.list` | PASS |  |
| assets | `aiAssets.skillSubmissions.create` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.skillSubmissions.uploadCredentials.create` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.skillSubmissions.retrieve` | SKIP | No owned submission exists; uploads/reviews need separate fixtures |
| assets | `aiAssets.skillSubmissions.cancel` | NOT_RUN | Requires a visible asset or dedicated install/submission/OAuth fixture; existing installations are not changed |
| assets | `aiAssets.skills.list` | PASS |  |
| assets | `aiAssets.skills.retrieve` | PASS |  |
| assets | `billings.list` | PASS |  |
| assets | `quota.retrieve` | PASS |  |
| drive | `drive.artifacts.list` | PASS |  |
| drive | `drive.artifacts.accesses.create` | PASS |  |
| drive | `drive.artifacts.accesses.batchGet` | PASS |  |
| drive | `drive.artifacts.capabilities.retrieve` | PASS |  |
| drive | `drive.artifacts.categories.retrieve` | PASS |  |
| drive | `drive.artifacts.favorites.update` | PASS |  |
| drive | `drive.artifacts.favorites.batchGet` | PASS |  |
| drive | `drive.artifacts.thumbnailOperations.retrieve` | NOT_RUN | Requires a supported artifact/share/thumbnail fixture; see integration guide |
| drive | `drive.artifacts.thumbnails.batchCreate` | NOT_RUN | Requires a supported artifact/share/thumbnail fixture; see integration guide |
| drive | `drive.artifacts.thumbnails.batchGet` | PASS |  |
| drive | `drive.artifacts.retrieve` | PASS |  |
| drive | `drive.artifacts.update` | PASS |  |
| drive | `drive.artifacts.delete` | PASS |  |
| drive | `drive.artifacts.download.retrieve` | PASS |  |
| drive | `drive.artifacts.origin.retrieve` | PASS |  |
| drive | `drive.artifacts.preview.retrieve` | PASS |  |
| drive | `drive.artifacts.share.retrieve` | PASS |  |
| drive | `drive.artifacts.share.update` | PASS |  |
| drive | `drive.artifacts.share.delete` | PASS |  |
| drive | `drive.copy` | PASS |  |
| drive | `drive.directUploads.create` | PASS |  |
| drive | `drive.directUploads.delete` | PASS |  |
| drive | `drive.directUploads.complete` | PASS |  |
| drive | `drive.directories.list` | PASS |  |
| drive | `drive.directories.retrieve` | PASS |  |
| drive | `drive.directories.head` | PASS |  |
| drive | `drive.directories.update` | PASS |  |
| drive | `drive.files.retrieve` | PASS |  |
| drive | `drive.files.head` | PASS |  |
| drive | `drive.files.update` | PASS |  |
| drive | `drive.files.delete` | PASS |  |
| drive | `drive.quota.retrieve` | PASS |  |
| drive | `drive.search.list` | PASS |  |
| drive | `drive.search.head` | PASS |  |
| drive | `drive.shares.content.retrieve` | NOT_RUN | Requires a supported artifact/share/thumbnail fixture; see integration guide |
| drive | `drive.shares.download.retrieve` | NOT_RUN | Requires a supported artifact/share/thumbnail fixture; see integration guide |
| drive | `drive.shares.meta.retrieve` | NOT_RUN | Requires a supported artifact/share/thumbnail fixture; see integration guide |
| drive | `drive.shares.preview.retrieve` | NOT_RUN | Requires a supported artifact/share/thumbnail fixture; see integration guide |
| feedback | `feedback.create` | NOT_RUN | Feedback writes have no cleanup API and notify the service workflow |
| feedback | `feedback.history.list` | PASS |  |
| feedback | `feedback.images.upload` | NOT_RUN | Feedback writes have no cleanup API and notify the service workflow |
