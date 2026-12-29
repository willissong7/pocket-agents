# Pocket Agent 公网接入方案与安全加固设计

> **适用版本**：`@ki-studio/pocket-agents`（`pagt` CLI，单端口 + 任意上下文子路径自适应模式）

---

## 一、 设计目标与公网就绪能力

**核心原则（安全底线）**：Pocket Agent 宿主机进程仅负责本地 HTTP 明文服务与业务层零信任鉴权，**严禁将 `3100` 端口裸奔映射至公网 HTTP**。公网接入必须在外层完成 **TLS 加密终结（HTTPS / WSS）**，确保手机经 4G/5G/公共 Wi-Fi 访问时，传输层加密与设备级 `ECDSA P-256` 双向校验同时生效。

Pocket Agent 当前已内置以下公网协同能力（无需改代码即可对接）：

| 能力项 | 实际行为与配置方式 |
| :--- | :--- |
| **单端口全托管** | 默认监听 `:3100`，同一端口同时承载静态 PWA 页面、REST 鉴权接口（`/auth/pair`、`/auth/challenge`、`/health`）与 Socket.IO 实时通道（`/socket.io/`），公网侧只需转发这 **1 个上游端口**。 |
| **公网域名与任意子路径一键配置** | 通过 `pagt` 交互菜单或 `pagt start -d --public pa.example.com:28443/pocket-agents` 指定（省略 `https://` 自动补全）。服务端自动将该 Origin 加入 CORS 与 Socket.IO 白名单，并在返回 `index.html` 时按请求来源动态注入 `<base>` 与 `<meta name="pagt-base">`（局域网访问自动为 `/`，公网访问自动为 `--public` 中的子路径，源码零硬编码；亦支持反代可选传 `X-Forwarded-Prefix` 覆盖）。 |
| **反代真实 IP 透传** | `pagt` CLI 启动时默认开启 `TRUST_PROXY=true`，Fastify 与 `SocketGuard` 自动解析 `X-Forwarded-For` / `X-Real-IP` / `X-Forwarded-Host`，确保 `IpRateLimiter`（**连续 5 次鉴权失败封禁 15 分钟**）与 `device_audit_logs` 记录真实手机公网 IP 而非代理本机 IP。 |
| **双二维码出码** | 配置 `--public` 后，`pagt pair` 自动同时输出「局域网直连（`#pair=<code>&mode=lan`）」与「网关公网（`#pair=<code>&mode=public`）」两个二维码。公网 HTTPS 下手机端自动启用原生 `WebCrypto` + `IndexedDB` 不可导出私钥模式。 |
| **心跳保活参数** | Socket.IO 服务端配置 `pingInterval = 25s`、`pingTimeout = 20s`，断线重连后自动携 `lastSeq` 补拉托管日志或重发 `session:observe` 拉齐只读卡片。 |

---

## 二、 方案选型全景对比

| 维度 | 方案一：自有公网 IP（IPv4/IPv6 + DDNS + 反代） | 方案二 A：Cloudflare Tunnel | 方案二 B：自有云主机 + `frp` | 补充方案：Tailscale 组网 VPN |
| :--- | :--- | :--- | :--- | :--- |
| **前置条件** | 宽带有公网 IPv4（或公网 IPv6）+ 域名 | 仅需 1 个域名（托管在 Cloudflare） | 1 台公网云主机 + 域名 | 宿主机与手机各装 Tailscale 客户端 |
| **延迟与稳定性** | **极低（直连，10–35 ms）**，带宽跑满宽带上行 | 中等偏高（经海外 Edge，120–250 ms） | **低且稳定（国内 BGP，20–50 ms）** | 低（P2P 打洞直连，失败时走中继） |
| **公网暴露面** | 暴露 1 个高位 HTTPS 端口 | 宿主机**零入站端口**（出站建隧道） | 仅云主机暴露端口，宿主机**零入站端口** | **零公网暴露面**（仅私有加密网可见） |
| **TLS 证书自动化** | ACME **DNS-01**（因家用封 80 端口）或私有两级 CA | 全自动（Cloudflare Edge 托管） | 云主机 Caddy/Certbot 全自动 | 无需证书或 `tailscale serve` 自动签发 |
| **手机端零安装** | 是（直接扫公网码用浏览器打开） | 是（直接扫公网码用浏览器打开） | 是（直接扫公网码用浏览器打开） | 否（手机需常开 VPN 开关） |
| **推荐场景** | **有公网 IP 时的首选** | **无公网 IP、零服务器成本快速落地** | **无公网 IP 且追求国内低延迟可控** | **极致隐私、不介意手机切 VPN** |

---

## 三、 方案一：自有公网 IP 地址接入

### 3.1 网络拓扑与请求-响应架构图

```mermaid
flowchart LR
    subgraph mobile["移动端（4G / 5G / 外部 Wi-Fi）"]
        PWA["手机浏览器 PWA<br/>HTTPS + WSS<br/>WebCrypto ECDSA 签名"]
    end

    subgraph pubnet["公网解析与边界"]
        DNS["DDNS 域名解析<br/>pa.example.com<br/>A / AAAA 动态更新"]
        Router["宽带路由器<br/>IPv4 端口映射 :28443 -> 宿主机 :28443<br/>或 IPv6 防火墙放行入站 :28443"]
    end

    subgraph host["宿主机（本地电脑）"]
        RP["反向代理（Caddy / Nginx）<br/>监听 :28443（TLS 终结）<br/>ACME DNS-01 自动续期证书<br/>覆写 X-Real-IP / X-Forwarded-For"]
        Server["Pocket Agent（Fastify 5 + Socket.IO）<br/>监听 0.0.0.0:3100（内网/本机）<br/>TRUST_PROXY=true<br/>PUBLIC_ENDPOINT=https://pa.example.com:28443"]
        Agents["本机 CLI Agent 生态<br/>node-pty 托管 + SessionWatcher 观测"]
    end

    PWA -->|"1. DNS 查询解析当前公网 IP"| DNS
    PWA -->|"2. HTTPS / WSS 加密请求 :28443"| Router
    Router -->|"3. NAT 转发 / IPv6 直达 :28443"| RP
    RP -->|"4. TLS 解密 -> HTTP / WS 明文回源 127.0.0.1:3100<br/>附带 X-Forwarded-For & Upgrade"| Server
    Server -->|"5. 鉴权通过 -> PTY 写 stdin / 读会话产物"| Agents
    Agents -->|"6. stdout 字节流 / 实时卡片"| Server
    Server -->|"7. HTTP 响应 / Socket.IO 推送"| RP
    RP -->|"8. TLS 重新加密回传"| Router
    Router -->|"9. 加密响应直达手机"| PWA
```

### 3.2 端到端请求-响应时序链路

```mermaid
sequenceDiagram
    autonumber
    participant Phone as "手机浏览器 PWA (5G)"
    participant Router as "家用路由器 (公网 IP:28443)"
    participant RP as "宿主机反代 (Caddy/Nginx :28443)"
    participant PA as "Pocket Agent (127.0.0.1:3100)"
    participant PTY as "本机 CLI Agent (node-pty)"

    Note over Phone,PA: "阶段 1：加载 PWA 静态资源与零信任挑战鉴权"
    Phone->>Router: "GET https://pa.example.com:28443/ (TLS 1.3)"
    Router->>RP: "TCP 转发至宿主机 :28443"
    RP->>PA: "GET http://127.0.0.1:3100/ (X-Real-IP: 手机公网IP)"
    PA-->>RP: "200 OK (dist/web/index.html + JS/CSS)"
    RP-->>Phone: "TLS 加密返回 PWA 页面"

    Phone->>RP: "POST https://pa.example.com:28443/auth/challenge (deviceId)"
    RP->>PA: "转发请求 + X-Forwarded-For: 手机公网IP"
    PA-->>Phone: "返回 challengeId + 一次性 nonce (10s TTL)"
    Note over Phone: "WebCrypto 私钥对 nonce 执行 ECDSA P-256 签名"

    Note over Phone,PA: "阶段 2：升级 WSS 长连接并校验设备公钥"
    Phone->>RP: "GET /socket.io/?EIO=4&transport=websocket (Upgrade: websocket)"
    RP->>PA: "透传 Upgrade/Connection + X-Forwarded-For + handshake.auth"
    Note over PA: "SocketGuard 验签 + IpRateLimiter 检查 + 审计落盘"
    PA-->>Phone: "101 Switching Protocols -> 立即推送 agent:snapshot & sessions:list"

    Note over Phone,PTY: "阶段 3：远程发令与实时流式响应闭环"
    Phone->>RP: "WSS 帧: emit agent:input (agentId, '帮我跑一下单测')"
    RP->>PA: "WS 帧透传至 127.0.0.1:3100"
    PA->>PTY: "pty.write('帮我跑一下单测\\r')"
    PTY-->>PA: "pty.onData(ANSI 输出) + 磁盘会话日志增量写入"
    PA-->>RP: "WS 推送: agent:output (xterm) + agent:card (结构化卡片)"
    RP-->>Phone: "WSS 加密帧实时送达手机界面"
```

> 完整的 Caddy / Nginx 独立站点与子路径配置示例详见用户手册：[docs/manual/02-public-ip-access.md](../manual/02-public-ip-access.md)。

---

## 四、 方案二：无公网 IP 场景（Cloudflare Tunnel / 自建反代 + Tailscale）

### 4.1 Cloudflare Tunnel（零云主机、免端口映射、自动 HTTPS）

```mermaid
flowchart LR
    subgraph mobile["移动端（4G / 5G）"]
        PWA["手机浏览器 PWA<br/>https://pa.example.com"]
    end

    subgraph cf["Cloudflare 全球边缘网络"]
        Edge["Cloudflare Edge (443)<br/>自动 TLS 1.3 证书终结<br/>原生 WebSocket 转发"]
    end

    subgraph host["宿主机（无公网 IP / 任意内网）"]
        CFD["cloudflared 守护进程<br/>主动出站建立持久隧道<br/>（零入站端口暴露）"]
        Server["Pocket Agent (:3100)<br/>TRUST_PROXY=true<br/>PUBLIC_ENDPOINT=https://pa.example.com"]
        Agents["本机 CLI Agent 生态"]
    end

    PWA -->|"1. HTTPS / WSS 请求 :443"| Edge
    CFD -.->|"0. 宿主机预先主动出站建连"| Edge
    Edge -->|"2. 经加密隧道反向推送请求"| CFD
    CFD -->|"3. 本地回环转发 http://127.0.0.1:3100"| Server
    Server -->|"4. 鉴权 + PTY 执行 / 会话观测"| Agents
    Agents -->|"5. 输出与实时卡片"| Server
    Server -->|"6. HTTP / WS 响应"| CFD
    CFD -->|"7. 经同一条加密隧道回传"| Edge
    Edge -->|"8. HTTPS / WSS 响应送达手机"| PWA
```

### 4.2 Tailscale 私有组网（零公网暴露面）

1. 宿主机与手机同时登录同一 Tailscale 账号；
2. 宿主机执行 `tailscale serve --bg 3100` 自动获得内网 HTTPS 域名；
3. 宿主机执行 `pagt start -d --public <your-host>.tailxxxx.ts.net && pagt pair` 扫码绑定即可。

---

## 五、 上线前必查：安全加固与高频避坑清单

| 检查项 | 风险 / 现象 | 必做加固动作 |
| :--- | :--- | :--- |
| **1. 防止伪造 `X-Forwarded-For` 绕过限流** | `pagt` 默认开启 `TRUST_PROXY=true`。如果宿主机 `3100` 端口被直接暴露到公网，攻击者可伪造任意 `X-Forwarded-For` 头绕过 IP 限流。 | 宿主机防火墙/路由器**严禁对外暴露 `3100` 端口**；反代层必须**覆写**（`$remote_addr`）而非追加 `X-Forwarded-For`。若完全不需要局域网直连，启动时可指定 `--host 127.0.0.1`。 |
| **2. Nginx WebSocket 60 秒断连** | Nginx 默认 `proxy_read_timeout 60s`，且未透传 `Upgrade`/`Connection` 头时 Socket.IO 会反复断开。 | 必须配置 `proxy_http_version 1.1`、`Upgrade`/`Connection` 头、`proxy_read_timeout 3600s` 与 `proxy_buffering off`。 |
| **3. 公网 HTTPS 与局域网 HTTP 独立配对** | 浏览器按 Origin 隔离 `localStorage` 与 `IndexedDB` 密钥。 | 正常安全隔离机制。切公网域名后扫描 `pagt pair` 输出的「二维码 2/2 · 网关公网」完成一次绑定即可启用原生 `WebCrypto` 不可导出私钥。 |
| **4. 弱网下 10 秒挑战过期** | 服务端 `ChallengeStore` 的一次性 `nonce` 有效期为 `10s`，极端弱网超时会返回 `401`。 | 确认宿主机系统时钟准确；前端指数退避重连会自动重新获取新 `nonce`。 |
| **5. 应急熔断与设备溯源** | 手机丢失或怀疑公网域名泄露。 | 在宿主机终端立即执行 `pagt panic`（一键清空全部设备并踢断所有在线连接），或通过 `pagt list` 检查异常 `last_ip` 后精准 `pagt revoke <deviceId>`。 |
