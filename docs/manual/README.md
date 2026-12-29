# Pocket Agent 使用手册（User Manual）

欢迎使用 **Pocket Agent（`pagt` CLI）** —— 开源自托管本地 CLI Agent 移动端指挥中心。通过手机或平板浏览器 / PWA，你可以实时观测或接管电脑上的 **Codex CLI、Claude Code、Antigravity (AGY) CLI、OpenCode、Pi Agent** 与自定义命令会话，并支持结构化状态卡片流、原生 `xterm` 终端以及安全只读文件阅读器。

---

## 一、 两种远程接入方式对比与选型

Pocket Agent 采用「宿主机单端口核心服务（默认 `:3100`）+ 可选外层反代网关」的统一架构。请根据你的网络条件选择对应的使用手册：

| 接入模式 | 适用网络场景 | 是否需要公网 IP | 是否需自配域名/反代 | 延迟与体验 | 对应文档 |
| --- | --- | --- | --- | --- | --- |
| **1. 局域网直连** | 手机与电脑在同一 Wi-Fi、公司内网，或已通过 Tailscale/ZeroTier 组网 | 不需要 | 不需要 | **最低（1–10 ms）**，零外部依赖 | [01-lan-access.md](./01-lan-access.md) |
| **2. 自有公网 IP / 域名网关** | 家庭/办公室宽带有公网 IPv4（或 IPv6），或部署在有公网 IP 的云主机上 | **需要** | **需要**（Caddy / Nginx 终结 TLS） | **极低（10–35 ms）**，完全自主可控 | [02-public-ip-access.md](./02-public-ip-access.md) |

> **混合并行提示**：同一台电脑**可以同时并存**两种方式——配置自有公网网关后，回到同一 Wi-Fi 下仍可通过局域网二维码近场高速直连，出门切 5G 则走公网网关地址继续操控同一个会话。

---

## 二、 前置条件与通用安装

### 2.1 环境要求

- **Node.js**：`>= 22.5.0`（使用了内置 `node:sqlite`）
- **操作系统**：macOS、Linux 或 Windows
- **可选本地 Agent CLI**：本机已安装的 `codex`、`claude`、`agy`、`opencode`、`pi` 等（未安装项会在手机启动器中自动标记「未安装」，不影响其余工具使用）

### 2.2 安装 `pagt` CLI

```bash
# 方式 A：通过 npm 全局安装（推荐）
npm install -g @ki-studio/pocket-agents

# 方式 B：从本仓库源码克隆构建并全局安装（Windows / macOS / Linux 通用，需 pnpm >= 9）
git clone https://github.com/willissong7/pocket-agents.git
cd pocket-agents
pnpm install
pnpm build
pnpm --dir packages/cli pack --out pocket-agents.tgz
npm install -g ./packages/cli/pocket-agents.tgz
```

验证安装成功并启动**交互式终端控制面板**：

```bash
pagt --version   # 或使用别名 pagent --version
pagt             # 打开交互式控制面板（无需记参数，↑/↓ 或数字键 1-7 操作）
```

---

## 三、 交互式终端引导演示（`pagt`）

不习惯记忆命令行参数的同学，安装完后直接在终端输入 `pagt` 即可进入全中文交互式菜单，主菜单将**「1. 局域网直连」「2. 自有公网」**两种接入模式并列置于最外层直达配置，并聚合设备管理、服务控制与自启、文件阅读白名单（支持 `↑/↓` 移动、`数字键 1-7` 直达、`Enter` 确认、`q / Esc` 返回）。

以下是按典型使用场景录制的 **iTerm2 实机交互短演示**（完整步骤说明请点击对应手册）：

- **场景 1 · 局域网直连（入门最快）**：输入 `pagt` → 进入「1. 局域网直连」→ 立即启动服务并生成二维码（详见 [01-lan-access.md](./01-lan-access.md)）
- **场景 2 · 自有公网域名**：进入「2. 自有公网 → 配置自有公网域名并生效（`--public`）」填入反代域名，生成内/外网双二维码（详见 [02-public-ip-access.md](./02-public-ip-access.md)）

![局域网启动后台服务与扫码配对交互演示](./images/demo-01-lan-pair.gif)

---

## 四、 高频核心功能速查

不管采用哪种网络接入模式，连入指挥中心后均可使用以下全部核心能力：

| 功能 | 说明与入口 |
| --- | --- |
| **零侵入发现与接管本地会话** | 自动扫描 Codex / Claude / AGY / OpenCode (`opencode.db`) / Pi 本地历史会话；点击即可只读预览，或点击「接管续聊」拉起后台伪终端续写。 |
| **卡片流与原始 `xterm` 双模视图** | 默认结构化消息卡片（含工作区信任提示、高危指令拦截 `[Y/n]` 与 3D 谷粒入桶动画）；右上角/切换栏可随时进入原生 `xterm` 终端执行交互斜杠命令（如 `/model`、`/resume`）。 |
| **远程只读文件阅读器** | Agent 输出中的工作区路径与 `file://` 链接自动转为 `1px` 下划线超链接；点击可阅读 Markdown 预览/源码、带行号定位的高亮代码、SVG/图片缩放以及**沙盒渲染的 `.html` 页面**（支持全景缩放/原尺横滑/源码）。 |
| **授权额外可读目录** | 默认仅限当前会话 `cwd` 且严格只读（`.env`、私钥文件始终拦截）；如需开放跨项目目录，执行 `pagt config files add <目录路径>`（即时热生效）。 |
| **用户态开机自启** | 执行 `pagt autostart on` 注册 macOS `LaunchAgent` / Linux `systemd --user` / Windows 登录任务（无需 `sudo`）。 |
| **设备治理与一键熔断** | `pagt list` 查看已绑设备；`pagt revoke [deviceId]` 踢下线；`pagt panic` 清空全部已绑设备并立即断开连接。 |
