# 自有公网 IP / 域名网关接入使用手册（Public IP & Reverse Proxy）

适用场景：你的电脑所处宽带有**公网 IPv4（含动态公网 IP）或公网 IPv6**，或本身运行在拥有公网 IP 的云主机/NAS 上，且你拥有自己的域名，希望在 **4G / 5G / 外部 Wi-Fi** 下低延迟、完全自主地访问本地电脑上的 Agent。

---

## 一、 交互链路图

![自有公网 IP 与域名网关接入链路](./images/public-ip-access-flow.svg)

### 安全架构核心原则
- **严禁裸奔端口**：**绝对不要在路由器上直接将 Pocket Agent 的 `3100` 端口映射到公网**。`3100` 是明文 HTTP 服务，仅用于局域网及本机回源。
- **外层 TLS 终结 + 原生 WebCrypto**：必须通过反向代理（推荐 **Caddy** 或 **Nginx**）在公网入口完成 HTTPS/WSS 加密终结，再回源到 `127.0.0.1:3100`。手机浏览器在 HTTPS 环境下会自动激活**不可导出 `ECDSA P-256` WebCrypto 私钥**。
- **自动真实 IP 透传**：`pagt` 默认开启 `TRUST_PROXY=true`，能够自动识别反代覆写的 `X-Real-IP` / `X-Forwarded-For`，确保 `IpRateLimiter`（连续 5 次鉴权失败封禁 15 分钟）和设备审计日志记录的是手机真实公网 IP。

---

## 二、 完整配置步骤

### 步骤 1：确认公网网络与域名解析（DDNS）

1. **校验公网 IP**：登录路由器管理页，确认 WAN 口 IP 与外网查询网站一致；如果走运营商 CGNAT 大内网无公网 IP，可向运营商申请公网 IPv4、改用 IPv6，或使用 Tailscale / ZeroTier 私网组网与 Cloudflare Tunnel 等隧道工具接入。
2. **端口选择**：
   - **家庭/办公宽带**：国内家用宽带默认封禁入站 `80` 和 `443`，**推荐选用高位端口**（例如 `28443` TCP）。
   - **公网云主机**：可直接使用标准 `443` HTTPS 端口。
3. **配置 DDNS**：若为动态公网 IP，部署 `ddns-go` 或路由器自带 DDNS，将域名（例如 `pa.example.com`）定时更新至最新公网 `A` / `AAAA` 记录。
4. **路由器放行**：
   - **IPv4**：在路由器端口转发规则中添加 `外部 28443 (TCP) -> 宿主机内网固定 IP : 28443`。
   - **IPv6**：在路由器防火墙放行入站规则 `目标宿主机 IPv6 : 28443 (TCP)`。
   - **切勿映射 `3100` 端口**。

---

### 步骤 2：配置外层 HTTPS 反向代理

#### 方式 A：Caddy（推荐，自动 ACME 证书 + 原生支持 WebSocket）

家庭宽带因为 `80` 端口被封，需采用 **DNS-01** 自动签发证书（以 Cloudflare DNS 插件版 Caddy 为例，其他 DNS 提供商同理）：

```caddyfile
https://pa.example.com:28443 {
    tls {
        dns cloudflare {env.CF_API_TOKEN}
    }

    reverse_proxy 127.0.0.1:3100 {
        header_up Host {host}
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-For {remote_host}
        header_up X-Forwarded-Host {host}
        header_up X-Forwarded-Proto {scheme}
        flush_interval -1
    }
}
```

#### 方式 B：Nginx（独立站点配置）

先通过 `acme.sh --dns` 等工具签好证书后，添加以下站点配置（务必保留 WebSocket 升级头、`proxy_buffering off` 与长连接超时）：

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 28443 ssl http2;
    listen [::]:28443 ssl http2;
    server_name pa.example.com;

    ssl_certificate     /etc/nginx/certs/pa.example.com/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/pa.example.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;

        # 关键：WebSocket / Socket.IO 长连接协议升级头
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;

        # 关键：覆写（而非追加）真实客户端 IP
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 关键：避免空闲 60s 被断开与终端输出缓冲延迟
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }
}
```

#### 方式 C：复用现有域名和端口（挂载子路径，例如 `/pocket-agents/`）

如果你的反代已经在同一个域名下托管了其他 Web 服务，不需要单独开新端口，只需挂载任意子路径并剥离前缀转发给 `127.0.0.1:3100`（Pocket Agent 会自动根据 `--public` 中的路径动态注入 `<base>`，零源码改动）：

```nginx
location = /pocket-agents {
    return 301 /pocket-agents/;
}

location /pocket-agents/ {
    proxy_pass http://127.0.0.1:3100/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_buffering off;
}
```

> 若使用 Caddy 挂载子路径：
> ```caddyfile
> redir /pocket-agents /pocket-agents/ 301
> handle_path /pocket-agents/* {
>     reverse_proxy 127.0.0.1:3100 {
>         header_up Host {host}
>         header_up X-Real-IP {remote_host}
>         header_up X-Forwarded-For {remote_host}
>         header_up X-Forwarded-Host {host}
>         header_up X-Forwarded-Proto {scheme}
>         flush_interval -1
>     }
> }
> ```

---

### 步骤 3：带上 `--public` 启动 Pocket Agent 并扫码配对

```bash
# 独立域名端口启动（省略 https:// 会自动补全）
pagt start -d --public https://pa.example.com:28443

# 若使用子路径挂载
pagt start -d --public https://pa.example.com:28443/pocket-agents

# 若需要开机自启也带上公网地址
pagt autostart on --public https://pa.example.com:28443
```

紧接着生成双二维码：

```bash
pagt pair
```

此时终端会**同时打印两张二维码**：
- **二维码 1/2 · 局域网直连**：在家用 Wi-Fi 内直连。
- **二维码 2/2 · 网关公网**：在 4G/5G 外网环境下扫码进入并完成电脑端 60 秒二次审批即可绑定。

> **提示**：由于 HTTP 局域网与 HTTPS 公网在浏览器中属于不同 Origin（密钥存储隔离），若你希望同一个手机同时拥有「回家走局域网 + 出门走公网」能力，建议两个二维码分别扫一次完成绑定。

#### 交互式终端操作演示（`pagt` → 2. 自有公网 → 配置公网域名并生效 → 生成双码）

无论服务是否已在运行，直接在 `pagt` 主菜单选择 **「2. 自有公网 → 配置自有公网域名（`--public`）」** 填入反代公网域名（如 `pa.example.com:28443`），即可保存并自动生成局域网与公网双二维码：

![配置自有公网域名并生成双二维码操作演示](./images/demo-02-public-domain.gif)

---

## 三、 公网接入排查清单

| 现象 | 检查与处理 |
| --- | --- |
| **网页能打开，但一直显示「握手中 / 连接中」且终端无输出** | 反代未正确透传 WebSocket `Upgrade` / `Connection` 请求头，或未设置 `proxy_buffering off` / `proxy_read_timeout 3600s`。 |
| **外网访问提示 CORS 或 401** | 确认 `pagt start` 传入的 `--public` 完整包含了协议、域名、非标端口和子路径，且必须与浏览器地址栏完全一致。 |
| **配对码刚扫过 1 次或提示无效** | 非纯局域网模式下默认配对码有效期较短（2 分钟或依监听配置），请重新 `pagt pair` 后尽快在手机完成确认并在电脑按下 `y` 批准。 |
| **已有 Cloudflare 域名但宽带无公网 IP** | 可使用 Cloudflare Tunnel（`cloudflared tunnel`）免端口映射反向暴露 `127.0.0.1:3100`，并在 Pocket Agent 中直接 `--public https://pa.example.com` 接入。 |
