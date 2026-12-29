# Pocket Agent (`@ki-studio/pocket-agents`)

开源自托管的本地 AI 命令行工具移动端指挥中心（Apache-2.0）。

通过手机浏览器（支持 PWA 添加到主屏幕）实时观测、接管电脑本地的 **Codex CLI、Claude Code、Antigravity (AGY) CLI、OpenCode、Pi Agent** 会话，兼顾结构化状态卡片流、原生 `xterm` 全彩终端与安全只读文件阅读器。所有代码与对话 100% 留在你自己的电脑，设备私钥本地生成、永不出手机。

---

## 环境要求

- **Node.js**：`>= 22.5.0`（使用 Node 内置 `node:sqlite`，推荐 Node 22 LTS）
- **操作系统**：macOS、Linux 或 Windows

---

## 快速安装与启动

```bash
# 全局安装
npm install -g @ki-studio/pocket-agents

# 打开全中文交互式控制面板（推荐，无需记忆子命令）
pagt
```

> 安装后提供全局短命令 **`pagt`**（兼容别名 `pagent`）。  
> **Windows PowerShell** 若提示禁止运行 `.ps1` 脚本，执行一次 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` 或改用 CMD 即可。

---

## 两种接入模式

1. **局域网直连（推荐家用 / 办公室同 Wi-Fi）**
   - 零配置、零域名、零证书，输入 `pagt` 进入「1. 局域网直连」立即生成二维码；
   - 手机扫码后呈现 16 位公钥指纹并进入 60 秒等待态，需回到电脑终端亲自按确认放行。
2. **自有公网 IP / 域名网关**
   - 拥有公网 IP 或自建 Caddy / Nginx 反向代理时，在 `pagt` 主菜单选「2. 自有公网」填写网关地址（或运行 `pagt start -d --public https://你的网关域名`）；
   - 重启后同屏输出「局域网直连 + 网关公网」双二维码，回家走内网、出门切 5G 扫公网码。

---

## 常用 CLI 命令

```bash
pagt                                  # 打开交互式控制面板（上下键 / 数字键直达）
pagt start -d                         # 后台常驻启动（默认监听 0.0.0.0:3100）
pagt start -d --public https://你的域名 # 配置自有公网网关入口并常驻启动
pagt pair                             # 生成配对二维码（双向人工审批）
pagt status                           # 查看运行状态、PID、局域网 IP 与自启状态
pagt logs -f                          # 实时查看后台日志
pagt list / pagt revoke / pagt panic  # 查看已绑设备、吊销单台设备或一键熔断
pagt config files add <目录>           # 授权额外只读预览目录（永久只读，自动拦截 .env/私钥）
pagt autostart on | off | status      # 开启 / 关闭用户态开机自启（无需 sudo）
pagt stop                             # 停止后台常驻服务
pagt --help                           # 查看完整帮助手册
```

- **数据与配置目录**：默认位于 `~/.pocket-agent/`（支持通过唯一环境变量 `PAGT_HOME` 自定义路径）。

---

## 完整卸载

若需要彻底卸载，请先关闭开机自启与后台进程再卸载全局包：

```bash
pagt autostart off
pagt stop
npm uninstall -g @ki-studio/pocket-agents

# （可选）清除本机配置、配对设备库与日志
rm -rf ~/.pocket-agent
```

---

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源，源码仓库：<https://github.com/willissong7/pocket-agents>。
