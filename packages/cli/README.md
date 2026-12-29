<p align="center">
  <img src="https://raw.githubusercontent.com/willissong7/pocket-agents/main/apps/web/public/icon.svg" alt="Pocket Agent Logo" width="84" height="84" />
</p>

<h1 align="center">Pocket Agent (<code>@ki-studio/pocket-agents</code>)</h1>

<p align="center">
  <strong>把电脑上的 AI 命令行助手装进口袋 —— 开源自托管本地 CLI Agent 移动端指挥中心</strong><br/>
  <sub>Self-hosted mobile command center for local CLI AI agents — currently supporting Codex CLI, Claude Code, AGY CLI, OpenCode &amp; Pi Agent, with more agent clients under active development.</sub>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ki-studio/pocket-agents">
    <img src="https://img.shields.io/npm/v/@ki-studio/pocket-agents?color=0891b2&label=npm" alt="npm version" />
  </a>
  <a href="https://github.com/willissong7/pocket-agents/blob/main/LICENSE">
    <img src="https://img.shields.io/badge/license-Apache--2.0-059669" alt="Apache-2.0 License" />
  </a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.5.0-339933?logo=node.js&logoColor=white" alt="Node.js >= 22.5.0" />
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-475569" alt="Cross Platform" />
  <a href="https://github.com/willissong7/pocket-agents">
    <img src="https://img.shields.io/badge/GitHub-willissong7%2Fpocket--agents-181717?logo=github" alt="GitHub Repository" />
  </a>
</p>

---

离开电脑不再断联。安装后只需一个 **`pagt`** 命令，即可通过手机或平板浏览器（支持 PWA 添加到主屏幕）实时观测、审批并接管本机 AI CLI 会话。**目前已原生支持 Codex CLI、Claude Code、Antigravity (AGY) CLI、OpenCode、Pi Agent 这 5 款主流客户端，更多 Agent 客户端的支持正在持续开发中**（欢迎提交 [GitHub Issue](https://github.com/willissong7/pocket-agents/issues) 反馈你希望接入的工具）。

**所有代码、会话记录与设备密钥 100% 留在你自己的电脑与手机本地，零第三方云端上传。**

<p align="center">
  <img src="https://raw.githubusercontent.com/willissong7/pocket-agents/main/docs/manual/images/demo-01-lan-pair.gif" alt="Pocket Agent pagt 交互式终端启动与扫码配对演示" width="760" />
</p>

---

## 核心特性

| 能力模块 | 核心亮点 |
| --- | --- |
| **多 CLI Agent 统一纳管** | 目前已原生支持 **Codex CLI / Claude Code / AGY CLI / OpenCode (`opencode.db`) / Pi Agent** 5 大客户端的进程热探测与历史会话发现（支持只读回溯、一键「接管续聊」与新开托管会话），**其他 Agent 客户端支持正在持续开发中** |
| **卡片流 + 原生 `xterm` 双模工作台** | 默认结构化消息卡片（高危 `[Y/n]` 指令防误触确认弹窗、`/` 原生斜杠指令补全、自定义快捷短语与断线 `seq` 补拉）；右上角一触切换原生全彩 `xterm` PTY 终端及手机虚拟按键栏 |
| **永久只读文件阅读器** | Agent 输出中的代码路径与 `file://` 链接自动转为超链接；支持代码高亮与行号定位、Markdown 渲染、Mermaid 手势缩放、SVG/图片预览与沙盒 HTML 预览；**永久只读、自动拦截 `.env*` 与私钥文件** |
| **零信任非对称鉴权** | 手机本地生成 `ECDSA P-256` 密钥对（HTTPS 下以 `extractable: false` 锁入浏览器 `IndexedDB`）；首次绑定强制经过电脑终端 **60 秒双向人工审批**，每次建连走 **10 秒一次性 `nonce`** 挑战签名 |
| **全中文交互式 TUI 面板** | 直接运行 `pagt` 即可通过方向键 / 数字键完成服务启停、端口/公网配置、双二维码生成、设备治理、开机自启与文件白名单管理，无需死记命令行参数 |
| **多台电脑独立隔离** | 一部手机可同时纳管多台 macOS / Windows / Linux 宿主机，凭证按 `hostId` 严格隔离，支持待审批跨主机红点提醒 |

---

## 环境要求

- **Node.js**：`>= 22.5.0`（使用了 Node 内置 `node:sqlite`，推荐 Node 22 LTS）
- **操作系统**：macOS、Linux 或 Windows
- **可选本机 Agent CLI**：目前已支持 `codex`、`claude`、`agy`、`opencode`、`pi`（未安装项会在手机端自动标注，不影响其余工具使用；更多 Agent 客户端持续适配中）

---

## 30 秒快速上手

```bash
# 1. 全局安装
npm install -g @ki-studio/pocket-agents

# 2. 打开全中文交互式控制面板（推荐）
pagt
```

> 安装后自动注册全局短命令 **`pagt`**（兼容别名 `pagent`）。  
> **Windows PowerShell** 若提示策略限制禁止执行 `.ps1`，运行一次 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` 或改用 CMD 即可。

---

## 两种网络接入模式

同一台电脑支持**同时并存**两种模式——在家同 Wi-Fi 扫局域网码超低延迟直连，出门 5G 扫自有公网码安全操控同一会话。

| 维度 | 1. 局域网直连（LAN） | 2. 自有公网 IP / 域名反代网关（Public） |
| --- | --- | --- |
| **适用场景** | 手机与电脑在同一 Wi-Fi、办公内网或 Tailscale / ZeroTier 组网内 | 宽带拥有公网 IPv4/IPv6、自建云主机反代，或配合 Cloudflare Tunnel |
| **依赖条件** | 零配置、零域名、零证书，开箱即用 | 自备域名并通过 Caddy / Nginx 终结 HTTPS/WSS |
| **加密与密钥** | 纯 HTTP 局域网下自动启用 `@noble/curves` 真 ECDSA P-256 签名 | 原生 `WebCrypto`（`extractable: false` 不可导出私钥）+ 全程 TLS |
| **快捷启动** | `pagt start -d && pagt pair` | `pagt start -d --public https://你的域名 && pagt pair` |
| **图文手册** | [局域网直连使用手册](https://github.com/willissong7/pocket-agents/blob/main/docs/manual/01-lan-access.md) | [自有公网反代接入手册](https://github.com/willissong7/pocket-agents/blob/main/docs/manual/02-public-ip-access.md) |

### 局域网直连交互链路

<p align="center">
  <img src="https://raw.githubusercontent.com/willissong7/pocket-agents/main/docs/manual/images/lan-access-flow.svg" alt="局域网直连架构与零信任交互链路" width="760" />
</p>

### 自有公网 / 反代网关配置演示与链路

支持独立域名端口或复用现有反代子路径（如 `https://pa.example.com:28443/pocket-agents`），自动注入 `<base>` 并同屏生成「局域网 + 公网」双二维码：

<p align="center">
  <img src="https://raw.githubusercontent.com/willissong7/pocket-agents/main/docs/manual/images/demo-02-public-domain.gif" alt="配置自有公网域名并生成双二维码演示" width="760" />
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/willissong7/pocket-agents/main/docs/manual/images/public-ip-access-flow.svg" alt="自有公网 IP 与域名网关接入链路" width="760" />
</p>

---

## 常用 CLI 命令速查

```bash
pagt                                     # 打开全中文交互式控制面板（↑/↓ 或数字键 1-7）
pagt start -d                            # 后台常驻启动（默认监听 0.0.0.0:3100）
pagt start -d -p 3200                    # 自定义端口后台启动
pagt start -d --public https://你的域名    # 绑定自有公网反代网关并常驻启动
pagt pair                                # 生成配对二维码并进入电脑端 60s 人工审批守卫
pagt status                              # 查看服务状态、PID、实时局域网 IP、已绑设备数与自启状态
pagt logs -f                             # 实时跟踪后台服务日志（支持 -n 行数 / --clear 清空）
pagt list                                # 查看所有已配对设备、最近 IP 与 16 位公钥指纹
pagt revoke [deviceId]                   # 吊销单台设备并立即断开活跃连接（不传 ID 交互选择）
pagt panic                               # 一键熔断：清空全部设备并立即断开所有连接
pagt config files add <目录路径>          # 热授权额外的只读文件预览目录（即时生效）
pagt config files list                   # 查看已授权额外只读目录
pagt autostart on | off | status         # 注册/卸载用户态开机自启（macOS/Linux/Windows，免 sudo）
pagt stop                                # 优雅停止后台常驻服务
pagt --help                              # 查看完整帮助手册（支持 pagt <子命令> --help）
```

- **配置与数据目录**：默认位于 `~/.pocket-agent/`，可通过唯一环境变量 `PAGT_HOME` 自定义路径。

---

## 安全与隐私设计

- **数据 100% 本地自托管**：服务端运行在你自己的电脑上，仅监听本机/受控局域网端口，不经过任何第三方中转服务器。
- **双向人工审批防误扫**：6 位一次性配对码错 3 次立即作废；手机提交公钥后必须由你在电脑终端核对 **16 位公钥指纹** 并选择「同意接入」才写入本地 `devices` 表，且审批接口仅限本机 Unix Socket (`0600`) / Windows 隔离 Named Pipe 访问，绝不暴露于网络端口。
- **防爆破与暴力限流**：同一 IP 连续 5 次鉴权失败自动封禁 15 分钟；反代场景下自动解析 `X-Real-IP` / `X-Forwarded-For` 精准审计。
- **文件阅读器永久只读**：仅允许读取当前会话工作区 `cwd` 及手动加入白名单的目录，经 `realpath` 严防符号链接逃逸，强制拦截 `.env*`、`*.pem`、`*.key`、`id_rsa` 等敏感凭据，且设计上永不支持远程编辑文件。

---

## 完整文档导航

- **使用手册总览**：[docs/manual/README.md](https://github.com/willissong7/pocket-agents/blob/main/docs/manual/README.md)
  - [局域网直连使用手册（LAN）](https://github.com/willissong7/pocket-agents/blob/main/docs/manual/01-lan-access.md)
  - [自有公网 IP / 域名反代接入手册（Caddy / Nginx / 子路径 / Tunnel）](https://github.com/willissong7/pocket-agents/blob/main/docs/manual/02-public-ip-access.md)
- **安全与密码学原理解析**：
  - [零信任认证与双向人工审批原理](https://github.com/willissong7/pocket-agents/blob/main/docs/security/auth-principle.md)
  - [密码学与浏览器安全上下文扫盲指南](https://github.com/willissong7/pocket-agents/blob/main/docs/security/crypto-primer.md)
  - [公网接入架构与安全加固方案](https://github.com/willissong7/pocket-agents/blob/main/docs/security/public-access-design.md)
- **贡献与架构规范**：
  - [项目目录结构规范](https://github.com/willissong7/pocket-agents/blob/main/docs/ARCHITECTURE.md)
  - [编码与安全开发规范](https://github.com/willissong7/pocket-agents/blob/main/docs/coding-standards.md)

---

## 完整卸载

```bash
pagt autostart off
pagt stop
npm uninstall -g @ki-studio/pocket-agents

# （可选）清除本机配置、配对设备库与运行日志
rm -rf ~/.pocket-agent
```

---

## 开源协议与署名

- **开源协议**：[Apache License 2.0](https://github.com/willissong7/pocket-agents/blob/main/LICENSE)
- **版权与署名**：Copyright 2026 Willis Song (Ki Studio)，详见 [NOTICE](https://github.com/willissong7/pocket-agents/blob/main/NOTICE)
- **问题反馈**：[GitHub Issues](https://github.com/willissong7/pocket-agents/issues)
