# qwenwork-enterprise-sdk

QwenWork Enterprise 的 TypeScript / JavaScript SDK。通过类型化 API、自动分页和流式事件，在应用中创建 AI 会话、调用企业智能体、上传文件，以及管理企业资源。

[English](README.md) · [npm](https://www.npmjs.com/package/qwenwork-enterprise-sdk) · [使用示例](https://github.com/qwen-work/qwenwork-enterprise-sdk/tree/main/examples)

## 安装

```sh
npm install qwenwork-enterprise-sdk
```

默认安装 `latest` 稳定版。体验开发版可使用 `npm install qwenwork-enterprise-sdk@dev`；安装指定版本时，在包名后追加版本号，例如 `@0.1.0`。

支持 Node.js 22+（在 22 和 24 上测试）、TypeScript 5.5+、ESM 和 CommonJS。App 客户端也支持现代浏览器。SDK 没有运行时 npm 依赖。

## 选择客户端并准备凭据

| 客户端                                                  | 适用场景                             | 认证凭据          | 运行环境         |
| ------------------------------------------------------- | ------------------------------------ | ----------------- | ---------------- |
| 从 `qwenwork-enterprise-sdk/app` 导入 `QwenWorkApp`     | 用户会话、企业智能体、文件、定时任务 | 用户 Access Token | Node.js 或浏览器 |
| 从 `qwenwork-enterprise-sdk/admin` 导入 `QwenWorkAdmin` | 用户、部门、应用等企业管理           | 企业 API Key      | 仅服务端 Node.js |

调用前，请从企业管理员或应用认证流程获取企业 API 地址和已授权的凭据。可以访问的资源由该凭据的权限决定。

`baseURL` 填写 HTTPS origin，例如 `https://your-api.example`，不包含 API 路径或查询参数。本地开发允许 loopback 地址使用 HTTP。API Key 必须保留在服务端；Admin 客户端不能在浏览器或 Web Worker 中运行。

## 创建会话

```ts
import { QwenWorkApp } from 'qwenwork-enterprise-sdk/app';

const app = new QwenWorkApp({
  baseURL: 'https://your-api.example',
  accessToken: 'your-user-access-token',
});

const session = await app.sessions.create({
  initial_prompt: { text: '帮我制定一份项目计划' },
});
console.log(session.session_id, session.status);
```

会话准备好后会自动执行 `initial_prompt`。创建响应表示任务已受理，不代表任务已完成。无需再次发送同一条 Prompt；后续消息使用 `app.sessions.prompts.create(session.session_id, { text: '...' })`。

如果应用需要动态提供凭据，可将 `accessToken` 替换为 `tokenProvider: async ({ signal }) => token`，从自己的认证流程返回 Token。两种方式只能选择一种。SDK 不负责申请或刷新 Token，收到 401/403 后也不会切换身份或自动刷新 Token。

也支持 CommonJS：`const { QwenWorkApp } = require('qwenwork-enterprise-sdk/app')`。

## 读取流式事件

以下示例继续使用上面创建的 `app` 和 `session`：

```ts
const stream = await app.sessions.events.stream(
  session.session_id,
  {},
  {
    idleTimeout: 120_000,
  },
);

for await (const frame of stream) {
  if (frame.kind === 'known' && frame.event === 'session_event') {
    console.log(frame.data);
  }
}
```

事件流通过异步迭代器读取。未知事件名会被保留；订阅错误和提前 EOF 会抛出异常。`prompt_response` 表示一轮结束，不代表整个会话结束。默认空闲超时为 120 秒。

需要恢复订阅时，将已处理的事件 ID 保存为字符串，并通过 `{ lastEventId: savedId }` 显式重新打开事件流。SDK 不会自动重连或重发 Prompt。退出循环、调用 `stream.close()` 或中止 `signal` 只关闭订阅，不会取消服务端任务。事件处理和检查点保存方式见[流式订阅示例](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/app.ts)。

## 调用企业智能体

App 客户端使用同一用户 Token 查询可用智能体并创建托管会话：

```ts
const agents = await app.managedAgents.list({ limit: 20 });
const agent = agents.data?.[0];
if (!agent) throw new Error('没有可用的智能体');

const managedSession = await app.managedSessions.create({
  agent: { type: 'agent', id: agent.id, version: agent.version },
  initial_events: [{ type: 'user.message', content: [{ type: 'text', text: '总结本周进展' }] }],
});
console.log(managedSession.id);
```

首条消息已随创建请求提交。后续消息使用 `app.managedSessions.events.send`，历史事件使用 `.events.list`，流式订阅使用 `.events.stream`。SDK 自动提供所需的协议版本 Header。

托管事件流以 `stream.lastEventId` 作为恢复检查点，它与 `frame.data.id` 中的事件 ID 不同。处理完事件再继续迭代，并按事件 ID 去重。正常 EOF 只表示订阅关闭，需要结合会话状态和事件判断任务结果。[企业智能体示例](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/managed-agent.ts)包含续聊、回答问题和恢复订阅。

## 上传文件

```ts
const file = await app.drive.uploadFile(
  {
    file: new Blob(['项目笔记'], { type: 'text/plain' }),
    path: '/docs/notes.txt',
  },
  {
    idempotencyKey: 'unique-key-for-this-upload',
    timeout: 120_000,
  },
);
console.log(file.path);
```

浏览器中也可将用户选择的 `File` 传入 `file`。`path` 是用户虚拟云盘中的绝对路径，不是本地文件路径。每次逻辑上传使用独立的幂等键，重试同一次上传时保留原键。

辅助方法会依次创建上传会话、上传文件内容并完成上传。失败时，`UploadError` 提供失败阶段和已知的上传会话 ID；该方法不包含自动分片上传和断点续传。将文件交给新会话时，在 `initial_prompt` 中传入 `files: [{ path: file.path }]`，完整用法见[上传示例](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/app.ts)。

## 管理调用与分页

在服务端运行 Admin 代码：

```ts
import { QwenWorkAdmin } from 'qwenwork-enterprise-sdk/admin';

const admin = new QwenWorkAdmin({
  baseURL: 'https://your-api.example',
  apiKey: 'your-server-api-key',
});

const page = await admin.users.list({ page: 1, page_size: 20 });
console.log(page);

for await (const user of admin.users.iterate({ page_size: 50 })) {
  console.log(user);
}
```

使用 `.list()` 读取单页，使用 `.iterate()` 跨页遍历。迭代器按需请求下一页，`break` 可停止分页。写入操作和请求选项见 [Admin 示例](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/examples/admin.ts)。

## 请求选项与错误处理

资源方法依次接收路径参数、参数对象和请求选项。字段名与 API 保持一致，例如 `page_size`、`initial_prompt`。可通过编辑器补全查看参数和响应类型，全部方法见[资源映射](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/openapi/resources.json)。

```ts
import { APIError } from 'qwenwork-enterprise-sdk';

try {
  const { data, requestId } = await app.sessions
    .list(
      { limit: 20 },
      {
        timeout: 15_000,
        maxRetries: 1,
      },
    )
    .withResponse();
  console.log(data, requestId);
} catch (error) {
  if (error instanceof APIError) {
    console.error(error.status, error.code, error.requestId);
  }
  throw error;
}
```

默认总请求超时为 30 秒，符合条件的操作最多重试 2 次。可在客户端或单次请求上设置 `timeout` 和 `maxRetries`，通过 `signal` 传入 `AbortSignal` 取消调用。非幂等写入、认证错误和业务冲突不会自动重试。要求幂等键的方法会在类型和运行时同时检查该键。

`APIError` 提供 `status`、`code`、`details`、`requestId`、`headers`、`body` 和 `cause`。也可使用 `AuthenticationError`、`PermissionDeniedError`、`RateLimitError`、`APITimeoutError`、`APIAbortError` 等具体错误类。排查失败调用时，请保留请求 ID。

`.withResponse()` 还会返回原始 `response`，其中的 JSON 正文已经被消费。重复等待同一个请求对象会复用同一次操作。对于直接返回文件 `Response` 的方法，请消费或取消其正文。浏览器下载需要显式 URL 时，可使用 `app.drive.shares.download.retrieve`。

## 帮助与贡献

可通过 [GitHub Issues](https://github.com/qwen-work/qwenwork-enterprise-sdk/issues)反馈可复现的问题，附上 SDK 版本和请求 ID，并移除凭据及敏感数据。构建、测试和发布 SDK 的说明见[贡献指南](https://github.com/qwen-work/qwenwork-enterprise-sdk/blob/main/CONTRIBUTING.md)。

## 开源协议

Copyright (c) QwenWork。本项目采用 [Apache License, Version 2.0](LICENSE)。生成的客户端支持代码保留 [Hey API 的 MIT 声明](THIRD_PARTY_NOTICES.md)。
