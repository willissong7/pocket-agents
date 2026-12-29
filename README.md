# Pocket Agent (`@ki-studio/pocket-agents`)

自托管的本地 CLI AI Agent 移动端指挥中心（Apache-2.0 开源）。

通过手机或平板浏览器（支持 PWA 添加到主屏幕），实时观测与接管电脑本地的 **Codex CLI、Claude Code、Antigravity (AGY) CLI、OpenCode、Pi Agent** 会话，兼顾结构化消息卡片流、原生 `xterm` 全彩终端与安全只读文件阅读器。所有代码、会话与密钥 100% 留在你自己的设备上。

---

## 核心特性

- **5 大主流 CLI Agent 统一纳管**：自动发现本机 Codex CLI、Claude Code、AGY CLI、OpenCode（含 `opencode.db`）与 Pi Agent 历史会话与活跃进程；支持只读浏览、无感接管续聊与随时新开后台托管会话。
- **双模交互工作台**：默认呈现结构化卡片流（高危 `[Y/n]` 防误触审批弹窗、3D 谷粒落桶提醒、`/` 原生斜杠指令与自定义快捷短语），并可一键切入原生 `xterm` 全彩 PTY 终端（配备移动端虚拟按键栏）。
- **永久只读文件阅读器**：Agent 输出中的文件路径与 `file://` 链接自动转为超链接；支持代码高亮与行号跳转、Markdown 预览、Mermaid 全屏手势缩放、SVG/图片预览与沙盒 HTML 预览；强制拦截 `.env*` 与私钥凭据，且永不支持远程编辑。
- **零信任非对称鉴权**：设备本地生成 `ECDSA P-256` 密钥对（HTTPS 下以 `extractable: false` 锁入 `IndexedDB`），首次扫码绑定强制经过电脑终端 60 秒二次人工审批，建连采用 10 秒一次性 `nonce` 挑战签名 + IP 限流保护。
- **开箱即用的双接入模式**：
  - **局域网直连**：零域名、零证书，同 Wi-Fi 下扫码直连；
  - **自有公网 / 反代网关**：配合 Caddy / Nginx / Cloudflare Tunnel 终结 HTTPS，同屏生成局域网 + 公网双二维码，多台电脑按 `hostId` 独立隔离管理。

---

## 环境要求

- **Node.js**：`>= 22.5.0`（使用内置 `node:sqlite`，推荐 Node 22 LTS）
- **操作系统**：macOS、Linux 或 Windows
- **源码构建依赖**：`pnpm >= 9`

---

## 快速上手

### 方式一：全局安装（推荐）

```bash
npm install -g @ki-studio/pocket-agents

# 启动全中文交互式控制面板（无需记忆子命令）
pagt
```

> 安装后注册全局短命令 **`pagt`**（兼容别名 `pagent`）。

### 方式二：从源码构建安装

```bash
pnpm install
pnpm build
pnpm --dir packages/cli pack
npm install -g ./packages/cli/ki-studio-pocket-agents-1.0.0.tgz
pagt --version
```

---

## 常用 CLI 命令

```bash
pagt                                     # 打开全中文交互式控制面板（↑/↓ 或数字键 1-7）
pagt start -d                            # 后台常驻启动（默认监听 0.0.0.0:3100）
pagt start -d --public https://你的域名    # 绑定自有公网反代网关并常驻启动
pagt pair                                # 生成配对二维码（电脑终端双向人工审批）
pagt status                              # 查看运行状态、PID、实时局域网 IP 与自启状态
pagt logs -f                             # 实时跟踪后台日志
pagt list                                # 查看已绑定设备与公钥指纹
pagt revoke [deviceId]                   # 吊销单台设备并立即断开连接
pagt panic                               # 一键熔断：清空全部设备并断开所有连接
pagt config files add <目录>              # 热授权额外的只读文件浏览目录
pagt autostart on | off | status         # 开启 / 关闭用户态开机自启（无需 sudo）
pagt stop                                # 优雅停止后台服务
pagt --help                              # 查看完整帮助手册
```

- **唯一配置与数据目录变量**：`PAGT_HOME`（默认 `~/.pocket-agent`）。

---

## 使用手册与安全文档

- **图文使用手册总览**：[docs/manual/README.md](./docs/manual/README.md)
  - [局域网直连使用手册（LAN）](./docs/manual/01-lan-access.md)
  - [自有公网 IP / 域名反代接入手册（Caddy / Nginx / 子路径 / Tunnel）](./docs/manual/02-public-ip-access.md)
- **安全与架构原理解析**：
  - [零信任认证与双向人工审批原理](./docs/security/auth-principle.md)
  - [密码学与浏览器安全上下文扫盲指南](./docs/security/crypto-primer.md)
  - [公网接入架构与安全加固方案](./docs/security/public-access-design.md)
- **开发者文档**：
  - [项目目录结构规范](./docs/ARCHITECTURE.md)
  - [目录职责与编码安全规范](./docs/coding-standards.md)

---

## 仓库结构与本地开发

```text
pocket-agents/
├── apps/
│   ├── server/          # Fastify + Socket.IO + node-pty + node:sqlite + pagt CLI
│   └── web/             # React 19 + Vite + Tailwind CSS + xterm.js PWA 前端
├── packages/
│   ├── shared/          # 零外部依赖的共享协议类型与 Zod Schema
│   └── cli/             # 对外发布的 npm 包（@ki-studio/pocket-agents），聚合后端与前端产物
└── docs/
    ├── manual/          # 面向用户的图文使用手册
    └── security/        # 鉴权、密码学与公网接入原理文档
```

### 本地开发与验证命令

```bash
pnpm install                                              # 安装全部 workspace 依赖
pnpm dev                                                  # 并行启动后端与前端开发服务器
pnpm --filter @pocket-agent/shared build                  # 修改 shared 后先重新构建契约包
pnpm typecheck && pnpm lint && pnpm test && pnpm build    # 全量类型检查、Lint、单测与构建
```

---

## 卸载方式

```bash
pagt autostart off
pagt stop
npm uninstall -g @ki-studio/pocket-agents
# 可选：删除本机配置与设备数据库
rm -rf ~/.pocket-agent
```

---

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源。
