# Pocket Agent 密码学与浏览器安全上下文扫盲指南

> 本文档面向不熟悉密码学底层术语的开发者，用大白话讲清 Pocket Agent 认证链路中出现的全部专业名词、它们之间的上下级关系，以及**为什么局域网 `http://192.168.x.x` 与 `https://` 下表现不同**。

---

## 一、先用一句话串联核心逻辑

Pocket Agent 做的认证本质上就一件事：**“配对留模板，每次连线按新纸条盖章”**。

- **配对时**：手机自己刻一枚私章（**私钥**）锁在自己手里，把配套的验章样本（**公钥**）通过 6 位配对码交给电脑存好；
- **每次连接时**：电脑现场撕一张写了随机编号的一次性纸条（**`nonce`**），手机用自己的私章在这张纸条上盖个章（**签名**）发回去，电脑拿当年存的验章样本核对真伪。

---

## 二、常见密码学名词通俗对照

| 代码 / 文档里的词 | 大白话含义 | 在本项目里的具体作用 |
| :--- | :--- | :--- |
| **非对称密钥对**<br>*(Keypair)* | **私钥 + 公钥** 这一对孪生工具 | 私钥只留手机端盖章；公钥发给电脑服务端验章。别人拿到你的公钥**反推不出**私钥 |
| **ECDSA P-256** | **印章的型号与数学流派** | 统一使用 256 位椭圆曲线签名规格，体积小、计算快，手机浏览器和电脑 Node.js 都原生认识 |
| **SHA-256** | **数字碎纸机 / 指纹机** | 把任意长度的内容压成固定 256 位的唯一摘要：① 盖章前先压缩待签内容；② 把很长的公钥算成 16 位短**指纹**（如 `a1b2 c3d4...`）方便双端人眼核对 |
| **SPKI** | **公钥的通用信封格式** | 手机浏览器导出公钥后打包成标准 `SPKI` 格式（Base64 字符串），电脑服务端拆信封时才不会报格式错误 |
| **`ieee-p1363`** | **印章盖出印泥的字节排版格式** | 同一个签名结果有两种常见排版：`ieee-p1363`（浏览器默认，固定 64 字节拼一起）和 `der`（Node.js 默认）。前端显式上报 `sigFormat: "ieee-p1363"`，服务端按这个排版验章 |
| **`nonce`** | **一次性挑战纸条** | 服务端每次临时生成的随机串（10 秒过期、用过即焚），防止中间人录下历史签名重放冒充 |

---

## 三、`WebCrypto`、`crypto.subtle`、`crypto.getRandomValues` 是什么关系？

它们是 **“规范统称 vs 具体的 JS API 属性”** 的上下级关系：

```mermaid
flowchart TD
    B["浏览器内置全局对象: window.crypto"] --> R["crypto.getRandomValues()<br/>(安全随机数生成器)"]
    B --> S["crypto.subtle<br/>(常被称为 WebCrypto 核心 API)"]
    R --> R1["HTTP 与 HTTPS 下都能用"]
    S --> S1["负责: 生成密钥 / 签名 / 验签 / 加密"]
    S1 --> S2["仅安全上下文可用:<br/>https:// 或本机 localhost / 127.0.0.1"]
    S1 --> S3["普通局域网 http://192.168.x.x 下<br/>浏览器直接将其禁用为 undefined"]
```

- **WebCrypto**：W3C 制定的“浏览器原生密码学能力规范”的**名字**。
- **`crypto.subtle`**：代码里真正干活的入口对象（`window.crypto.subtle`）。浏览器厂商规定**只能在安全上下文（HTTPS 或本机回环地址）下才会出现**。
- **为什么浏览器在 `http://192.168.1.231:3100` 下禁用 `crypto.subtle`？**
  浏览器担心明文 HTTP 网页被局域网中间人篡改 JS 代码，所以只要不是 `https://` 且不是本机 `localhost`/`127.0.0.1`，`crypto.subtle` 直接为 `undefined`，同时网页内摄像头（`getUserMedia`）和完整 PWA 离线能力也会受限。
- **浏览器自带 `crypto.subtle` 的关键优势：`extractable: false`（不可导出保护）**
  调用 `crypto.subtle.generateKey(..., false, ...)` 生成私钥后存入浏览器 `IndexedDB`，相当于把私钥锁进了浏览器底层的**黑盒保险箱**：页面 JS 只能请求它签名 `nonce`，**连 JS 自己都读不出私钥的原始字节**，即使遭遇 XSS 也无法盗走私钥。

---

## 四、HTTP 局域网下的纯 JS P-256 兜底需要修改服务端验证逻辑吗？

**完全不需要！服务端验证逻辑保持 100% 一致。**

```mermaid
flowchart LR
    subgraph Client["手机浏览器端 (盖章端 · 二选一算出同样格式)"]
        C1["场景 A: 走网关 HTTPS / localhost<br/>用浏览器原生 crypto.subtle<br/>(私钥不可导出, 最安全)"]
        C2["场景 B: 局域网纯 HTTP IP<br/>用纯 JS 库 @noble/curves<br/>(不依赖 crypto.subtle, 也能算真签名)"]
    end

    C1 -->|"输出完全一致的:<br/>SPKI 公钥 + P-256 ieee-p1363 签名"| Server["电脑服务端 (verifyEcdsaSignature)<br/>同一套 Node crypto.verify 验证逻辑<br/>完全不改代码"]
    C2 -->|"输出完全一致的:<br/>SPKI 公钥 + P-256 ieee-p1363 签名"| Server
```

1. **数学本质完全相同**：`@noble/curves` 算的同样是标准 **ECDSA P-256 + SHA-256**，仅依赖浏览器在 `http://` 下也放行的 `crypto.getRandomValues()`。
2. **产出格式完全一致**：纯 JS 产出的 `publicKeySpki` 和 `signature`（`ieee-p1363` 64 字节）在二进制层面与浏览器原生 `crypto.subtle` **100% 相同**。
3. **服务端零分支**：电脑端 `verifyEcdsaSignature()` 使用同一套验签代码真校验，见 [web-crypto-key-provider.ts](../../apps/web/src/auth/web-crypto-key-provider.ts)。
4. **安全差异清晰透明**：纯 HTTP 局域网模式下私钥保存在本地浏览器存储中（无 `extractable: false` 黑盒隔离）且走内网明文 HTTP/WS；一旦通过外层反向代理启用 HTTPS，自动切换为原生 `WebCrypto` 不可导出模式。

---

## 五、两种部署形态差异对照

| 维度 | 形态 1：纯内网直连 (`http://192.168.x.x:3100`) | 形态 2：跨主机网关终结 HTTPS (`https://域名` -> 后端 HTTP) |
| :--- | :--- | :--- |
| **Pocket Agent 本体需要配置证书吗？** | 不需要（纯 HTTP） | 不需要（后端纯 HTTP，证书在网关上） |
| **手机端签名引擎** | `@noble/curves` 纯 JS 真 P-256 签名 | 浏览器原生 `WebCrypto` (`crypto.subtle`) |
| **服务端验签逻辑** | 同一套 `verifyEcdsaSignature` 真验签 | 同一套 `verifyEcdsaSignature` 真验签 |
| **私钥存储防护** | 手机浏览器本地存储（纯内网可信环境适用） | `IndexedDB` + `extractable: false` 不可导出黑盒 |
| **如何扫码配对** | **手机系统原生相机**直接扫终端二维码跳转 `#pair=` | 系统相机 **或** 网页内置摄像头扫码均可 |
| **传输加密 / PWA 桌面版** | 内网明文 / 受限 | 公网全程 TLS 加密 / 完整 PWA 体验 |
