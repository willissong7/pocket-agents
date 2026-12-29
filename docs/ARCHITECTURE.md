# 项目目录结构规范

> 本文件定义 `pocket-agents` 开源仓库的目录放置与命名约定；详细模块边界与安全编码基准另见 [docs/coding-standards.md](./coding-standards.md)。

## 目录职责

- `apps/server/`：宿主机后端与 CLI 源码（Fastify + Socket.IO + `node-pty` + `node:sqlite` + 外部会话监听 + 远程只读文件服务 + `pagt` 交互式控制面板），私有包 `@pocket-agent/server`，通过 `exports["./cli"]` 暴露 CLI 入口
- `apps/web/`：移动端/PC 端 PWA 指挥中心前端源码（React 19 + Vite + Tailwind CSS + xterm.js），私有包 `@pocket-agent/web`
- `packages/shared/`：纯 TypeScript 共享协议与 Zod Schema（`@pocket-agent/shared`），零 Node/DOM 依赖
- `packages/cli/`：唯一对外发布的开源 npm 包（`@ki-studio/pocket-agents`，全局命令 `pagt` / `pagent`），通过 `esbuild` 将 `server` + `shared` 打入 `dist/bin.js`，并将 `apps/web` 构建产物拷入 `dist/web/`
- `docs/`：随开源仓库留存的正式文档目录：
  - `docs/ARCHITECTURE.md`：目录结构规范（本文件）
  - `docs/coding-standards.md`：编码与安全开发规范
  - `docs/manual/`：面向用户的图文使用手册（局域网直连、自有公网网关）
  - `docs/security/`：零信任认证原理、密码学扫盲与公网安全加固文档

## 文件放置规范

- 共享类型、Socket 事件名、Zod 校验 Schema → `packages/shared/src/`
- 后端鉴权与 SQLite 存储 → `apps/server/src/auth/`
- 后端 Agent 进程桥接、外部会话监听与 Provider 策略 → `apps/server/src/bridge/` 及 `apps/server/src/bridge/providers/`
- 后端远程只读文件预览与路径守卫 → `apps/server/src/files/`
- 后端 CLI 子命令、守护进程、开机自启与自绘 TUI → `apps/server/src/cli/`
- 后端环境配置与白名单加载 → `apps/server/src/config/`
- 前端页面级组件 → `apps/web/src/pages/`；复用组件 → `apps/web/src/components/`；全局状态 → `apps/web/src/stores/`；鉴权与 Socket 客户端 → `apps/web/src/auth/`、`apps/web/src/socket/`
- 单元测试与被测源码同目录就近放置（`*.test.ts`）

## 命名约定

- 目录名、工具脚本、配置文件、非组件 TS 文件：统一 `kebab-case`（如 `session-watcher.ts`、`device-store.ts`、`coding-standards.md`）
- React 组件文件：`PascalCase`（如 `ConsoleHeader.tsx`、`ExternalSessionView.tsx`）
- 测试文件：`<目标文件名>.test.ts`

## 禁止事项

- 严禁在仓库根目录散落业务源码、临时脚本或测试产物
- 严禁在 `packages/shared/` 引入 Node 内置模块或浏览器 DOM API
- 严禁在 `packages/cli/` 中使用 `../../../apps/server/...` 相对路径跨包导入，统一使用 `@pocket-agent/server/cli`
- 严禁将私有包（如 `@pocket-agent/server`）写入 `packages/cli/package.json` 的 `dependencies`（仅允许放 `devDependencies`）
- 严禁读取通用 `DATA_DIR` 环境变量，唯一目录环境变量为 `PAGT_HOME`（默认 `~/.pocket-agent`）
- 严禁将 `*.tgz`、本机绝对路径或真实凭据提交入库
- 根目录 `package.json` 的 `"name"` 严禁与子包重名（保持 `"pocket-agents-monorepo"`）
