# Pocket Agent 认证与配对原理解析

> **延伸阅读**：[crypto-primer.md](./crypto-primer.md)（密码学名词与浏览器安全上下文扫盲） · [public-access-design.md](./public-access-design.md)（自有公网接入与安全加固）

---

## 1. 一句话原理
**私钥（钥匙）死锁在手机本地永远不上网，公钥（锁芯）存在电脑白名单；每次连接时电脑现发一个 10 秒过期的一次性随机数 `nonce`，手机用钥匙对 `nonce` 签名，电脑用锁芯验签放行。**

```mermaid
flowchart LR
    Phone["手机端 (私钥锁在本地)"] -->|"1. 扫码配对: 上传公钥存白名单"| Server["电脑端 (保存公钥)"]
    Server -->|"2. 每次建连: 发一次性 nonce"| Phone
    Phone -->|"3. WS 握手: 提交对 nonce 的签名"| Server
```

---

## 2. 为什么不用“密码 / 固定 Token”？
- **固定密码/Token**：每次连接都要把秘密发给服务器，且前端通常存在 `localStorage`，一旦被 XSS 读取或泄露就能永久冒充。
- **非对称签名（`ECDSA P-256`）**：
  - Web 端私钥以 `extractable: false` 存入 `IndexedDB`——JS 只能请求浏览器用它“签名”，**永远读不出私钥明文**。
  - 每次签的都是服务端刚发的随机 `nonce`（用完即删），抓包截获历史签名也无法重放。
  - HTTPS/WSS 负责“防窃听”，非对称签名负责“确认你是你”。

---

## 3. 极简两阶段完整链路（入参 / 出参）

### 阶段一：首次扫码配对与电脑端双向人工审批（只做 1 次）
1. **电脑生成门禁并挂起等待**：运行 `pagt pair`，内存生成 6 位 `pairingCode`（局域网模式 300s / 默认 120s 有效，错 3 次作废），输出统一 URL 二维码（仅地址与 `mode` 字段不同，其余完全一致；向下兼容旧版无 `mode` 链接与 JSON `{ "endpoint", "pairingCode" }`），**终端保持等待态（按 `Esc / Ctrl+C` 退出时自动作废未使用的配对码，防止遗留无人看管的僵尸二维码）**：
   - **局域网直连**：`http://192.168.1.231:3100/#pair=849201&mode=lan`
   - **自有公网反代（`--public`）**：`https://你的域名:28443/pc1/#pair=849201&mode=public`
   *(说明：`pair` 与 `mode` 均置于 URL `#` 片段后，浏览器发 HTTP 请求时不会将其传往网关日志；扫码后前端直接将 `{ endpoint, mode }` 存入本地电脑清单，零猜测区分访问模式。)*
2. **手机/PC 提交绑定申请 `POST /auth/pair`（暂不入库）**：手机扫码或 PC 输码后本地生成 `ECDSA P-256` 密钥对，把公钥发给电脑：
   - **入参**：`{ pairingCode, publicKeySpki, sigFormat, deviceName }`
   - **电脑处理**：核对 `pairingCode` 无误 → **立即消费该配对码，但不写入 `devices` 表** → 在内存创建一条 **60s 有效** 的待审核申请（`pending_pair_request`），并通知正在等待的 `pagt pair` 终端。
   - **出参（`202 Accepted`）**：`{ status: "pending_approval", requestId, requestSecret, fingerprint, expiresAt }` → 手机/PC 页面进入 **「等待电脑端审核确认」** 界面，清晰展示公钥指纹供双端肉眼核对。
3. **电脑终端人工审核 + 客户端短轮询结果 `GET /auth/pair/:requestId`**：
   - **终端展示**：`pagt pair` 通过本机 `admin.sock`（权限 `0o600`；Windows 下为隔离 Named Pipe）实时收到待审核申请，响铃提示并弹出卡片：**申请设备名、来源真实 IP、接入模式（`lan`/`public`）与 16 位公钥指纹**；
   - **选择同意接入**：`pagt pair` 经本机 IPC 下发同意指令（**网络端口严禁暴露任何审批接口，杜绝远程自审**）→ 服务端将手机公钥正式写入本机 SQLite `devices` 表并签发 `deviceId` → 手机端每 1 秒携带 `X-Pair-Secret: <requestSecret>` 轮询 `GET /auth/pair/:requestId` 收到 `{ status: "approved", deviceId, fingerprint }` 后自动落盘并进入指挥中心；
   - **选择拒绝 / 60s 超时 / 终端提前取消**：立即销毁该待审核申请，**零数据写入 `devices` 表** → 手机端收到 `{ status: "rejected" | "expired" }`，明确提示电脑端已拒绝本次绑定。

### 阶段二：日常建立 WebSocket 连接（仅建连 / 重连时验证，连上后全程免验）
1. **领一次性考题 `POST /auth/challenge`**：
   - **入参**：`{ deviceId }`（电脑确认设备未被吊销后，在内存存入一条**严格一对一**的 10s 过期记录：`challengeId -> { deviceId, nonce, expiresAt }`）
   - **出参**：`{ challengeId, nonce, expiresAt }`
   - *(关系说明：`challengeId` 是考卷编号/索引，`nonce` 是要签名的随机考题，二者严格 1:1 绑定且一次性消费。)*
2. **签名并握手 `io(endpoint, { auth })`**：
   - 手机用本地私钥**直接对 `nonce` 签名**，发起连接时在 `auth` 携带：
   - **入参**：`{ deviceId, challengeId, signature, sigFormat }`（无需回传 `nonce`）
   - **电脑 `io.use()` 验签**：按 `challengeId` **原子取出并立刻删除**对应 `nonce` → 检查 `deviceId` 一致 → 用白名单公钥调用 `crypto.verify()` 验签 → 通过放行，失败直接拒绝握手返回 `401`。
   - **连接建立后**：该长连接已绑定设备身份，后续收发日志与指令**无需再每次验签**，直到断线重连才重新自动走一次阶段二。

---

## 4. 跨端、局域网纯 HTTP 与常见兜底
1. **为什么先 HTTP 拿 `nonce` 再连 WS？** Socket.IO 的 `io.use()` 门卫在 WS 升级前执行，无法先发题再等回传；拆成两步能把未授权连接直接挡在门外。
2. **公网网关终结 HTTPS + 局域网纯 HTTP 直连如何兼容？**
   - **跨主机网关模式（`https://网关域名` → 内网 HTTP 转发）**：浏览器看到的是 `https://` 安全上下文，原生 `WebCrypto`（`extractable: false`）与网页相机扫码全部满血生效，Pocket Agent 服务端只需保持纯 HTTP 运行。
   - **纯内网直连模式（`http://192.168.x.x:3100`，未接网关且不开 HTTPS）**：浏览器在非安全 HTTP IP 下会禁用 `crypto.subtle`。前端在 `WebCryptoKeyProvider` 内**自动按需动态导入 `@noble/curves`** 执行纯 JS `ECDSA P-256` 密钥生成与签名（HTTPS 下不会加载该库，且该库不参与任何其他业务功能）。其产出的 `SPKI` 公钥与 `ieee-p1363` 签名字节格式与原生 `WebCrypto` 完全一致，**服务端仍用同一套 `verifyEcdsaSignature` 真验签，无需额外后端验证分支**；扫码时用手机系统原生相机扫终端 `/#pair=` 二维码直达绑定。
3. **跨端兼容（Web / 原生移动端）**：Web（`Web Crypto / @noble/curves + IndexedDB`）和原生 Android（`Android Keystore`）都用 `ECDSA P-256 + SPKI 公钥`，只是签名编码不同（Web 默认 `ieee-p1363`，Android 默认 `der`），请求带 `sigFormat` 字段服务端自动兼容。
4. **清缓存丢私钥怎么办？** HTTPS 网关下引导安装为 PWA 降低清理概率；若丢失私钥，在电脑执行 `pagt revoke` 移除旧设备后重新 `pagt pair` 重绑即可。
