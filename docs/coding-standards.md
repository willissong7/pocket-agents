# Pocket Agent 目录结构与编码规范

> **适用范围**：`pocket-agents` 全仓库（`pnpm` Monorepo），作为贡献者与开发者的目录约束与静态检查基准。

---

## 1. 仓库目录结构

```text
pocket-agents/
├── docs/
│   ├── ARCHITECTURE.md             # 目录职责与文件放置规范
│   ├── coding-standards.md         # 编码与安全规范（本文件）
│   ├── manual/                     # 面向用户的局域网与自有公网使用手册
│   └── security/                   # 认证原理、密码学扫盲与公网安全设计
├── packages/
│   ├── shared/                     # 纯 TS 共享契约（禁止引入 Node 或 DOM 依赖）
│   │   └── src/
│   │       ├── protocol.ts         # HTTP / Socket.IO 请求响应与事件类型
│   │       ├── agent.ts            # AgentStatus 与白名单配置类型
│   │       ├── file-viewer.ts      # 远程只读文件阅读器协议与校验 Schema
│   │       └── index.ts
│   └── cli/                        # 唯一可发布开源 CLI 包（@ki-studio/pocket-agents，bin: pagt / pagent）
├── apps/
│   ├── server/                     # Node.js 宿主机后端（默认 127.0.0.1，支持受控局域网监听与反代转发）
│   │   ├── src/
│   │   │   ├── auth/               # pairing, challenge-store, device-store, pair-approval-store, socket-guard, rate-limit
│   │   │   ├── bridge/             # agent-manager, pty-adapter, session-watcher, incremental-jsonl, process-probe, agy-meta, providers/
│   │   │   ├── files/              # path-guard, file-service（永久只读文件阅读与敏感文件拦截）
│   │   │   ├── cli/                # pair, list, revoke, panic, menu, autostart, daemon, admin-ipc
│   │   │   ├── config/             # env 校验、agents.config.json 与 file-access.json 加载器
│   │   │   └── index.ts            # Fastify + Socket.IO 启动入口
│   │   └── agents.config.json      # 白名单 Agent 配置模板
│   └── web/                        # React + Vite + Tailwind PWA 指挥中心前端（lan / public 双模）
│       ├── public/                 # manifest.webmanifest 与 PWA icon.svg
│       └── src/
│           ├── auth/               # AuthClient, IKeyProvider, WebCryptoKeyProvider (IndexedDB + 纯 HTTP @noble/curves 兜底), host-registry
│           ├── socket/             # SocketClient（自动拿 nonce 签名重连 + seq 补拉）
│           ├── stores/             # MultiHostPool 多电脑状态、文件阅读器状态与日志缓冲
│           ├── components/         # 纯 UI 组件（icons/BrandIcons, InboxSessionFeed, TerminalView, file-viewer/, StatusBadge 等）
│           ├── pages/              # 页面容器（HostsPage, InboxPage, PairPage, ConsolePage, SettingsPage）
│           ├── App.tsx
│           └── main.tsx
├── pnpm-workspace.yaml
├── tsconfig.base.json              # 全局严格 TS 配置
└── package.json                    # 根脚本：dev / build / typecheck / lint / test
```

---

## 2. 模块职责与文件放置边界

| 目录 | 允许职责 | 禁止事项 |
| --- | --- | --- |
| `packages/shared` | 共享 `type` / `interface`、事件名常量、纯校验 schema | 禁止 `import` 任何 `node:*` 模块或 `window` / `document` |
| `apps/server/src/auth` | 设备注册、挑战存储、配对审核队列、WS 握手守卫、IP 限流 | 禁止直接操作 `node-pty` 或业务转发 |
| `apps/server/src/bridge` | Agent 进程启停、PTY I/O、状态解析、环形缓冲与外部会话监听 | 禁止绕过 `auth` 直接暴露接口或执行前端传入的自由 Shell 命令 |
| `apps/server/src/files` | 基于目录白名单与 `realpath` 校验的**永久只读**文件预览 | 禁止提供任何写入/修改/删除文件能力；禁止绕过 `.env`/私钥敏感文件拦截 |
| `apps/web/src/auth` | **唯一**允许调用 `crypto.subtle`、`IndexedDB` 及纯 HTTP 兜底库 `@noble/curves` 的层 | 禁止向上暴露私钥对象、禁止绕过 `IKeyProvider`，严禁在认证之外的模块引入 `@noble/curves` |
| `apps/web/src/components` | 纯 UI 渲染与事件回调 props | 禁止直接发起 HTTP/WS 请求或读写 `localStorage` |
| `apps/web/src/pages` | 路由页面、组合 `stores` 与 `components` | 禁止散落底层密码学或协议拼接代码 |

---

## 3. 命名约定

- **目录 / 普通 TS 文件**：`kebab-case`（如 `log-buffer.ts`、`pty-adapter.ts`）
- **React 组件文件与导出名**：`PascalCase.tsx`（如 `TerminalView.tsx`、`PairPage.tsx`）
- **类型 / 核心抽象接口**：`PascalCase`（抽象端口使用 `IKeyProvider`、`IAgentAdapter`）
- **函数 / 变量**：`camelCase`；**常量 / 环境变量**：`UPPER_SNAKE_CASE`
- **Socket.IO 事件名**：`domain:action` 小写冒号分隔（如 `agent:input`、`sync:pull`、`file:read`），统一定义于 `@pocket-agent/shared`

---

## 4. 编码与安全规范

1. **强类型与边界校验**：
   - `tsconfig.base.json` 强制开启 `strict: true` 与 `noUncheckedIndexedAccess: true`，**禁止使用 `any`**。
   - 所有跨网络边界的入参（HTTP Body、Socket 事件）必须在入口用 `zod` 做运行时校验，禁止盲目 `as` 断言。
2. **精简模块化**：
   - 保持函数单一职责、优先用**早返回（Early Return）**避免深层嵌套。
   - 共享契约（类型、事件名）一律从 `@pocket-agent/shared` 导入，禁止前后端各自硬编码重复定义。
3. **错误处理与日志**：
   - 鉴权接口与 `io.use()` 失败对外**统一返回 `401 Unauthorized`**，详细失败原因仅写入本地服务日志。
   - 日志禁止打印 `nonce`、`signature`、`pairingCode` 等敏感凭证。
4. **安全开发红线**：
   - **默认监听 `127.0.0.1`，受控放开局域网绑定**：默认仅绑 `127.0.0.1`；仅在显式配置跨主机 HTTPS 网关转发或纯内网直连模式时允许绑定局域网地址并配合 `TRUST_PROXY`；生产环境严禁启用 `DEV_BYPASS_AUTH`（检测到直接报错退出）。
   - **禁止 URL 传参凭证**：禁止将 `deviceId`、`signature` 放进 Query String。
   - **禁止自由 Shell 注入**：`bridge` 只能启动 `agents.config.json` 白名单内配置的 `agentId`。
   - **私钥保护**：HTTPS/localhost 安全上下文下 `WebCryptoKeyProvider` 必须设置 `extractable: false`；纯 HTTP 局域网降级场景下使用 `@noble/curves` 生成真 ECDSA P-256 密钥与签名。
   - **远程文件阅读严格只读**：严禁暴露写文件接口，且必须做 `realpath` 符号链接解析与敏感文件（`.env*`、`*.pem`、`*.key`、`id_rsa` 等）永久拦截。
5. **代码检查门禁**：修改 `packages/shared` 后需先执行 `pnpm --filter @pocket-agent/shared build`，每次功能改动完成后必须按顺序通过 `pnpm typecheck && pnpm lint && pnpm test && pnpm build`。
