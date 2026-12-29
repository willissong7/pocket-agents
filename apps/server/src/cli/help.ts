export const CLI_VERSION = '1.0.1';

const MAIN_HELP = `
Pocket Agent CLI (pagt / pagent) v${CLI_VERSION}
自托管本地 CLI Agent 移动端指挥中心

用法:
  pagt                      打开交互式控制面板（上下键选择操作，无需记忆命令）
  pagt <命令> [选项]        直接执行指定子命令
  pagt <命令> --help        查看指定子命令的详细参数说明

服务管理:
  start [-p 端口] [--public URL] [-d]   启动服务（-d 后台常驻运行，默认端口 3100）
  stop                                  停止后台运行的服务
  status                                查看服务运行态、PID、实时局域网 IP 与自启状态
  logs [-n 行数] [-f] [--clear]         查看、实时跟踪或清空后台服务日志

设备与配对:
  pair                                  生成 120s 配对二维码（实时探测当前网卡 IP）
  list                                  查看已绑定设备与公钥指纹
  revoke [deviceId]                     吊销指定设备并踢下线（不传 ID 时交互选择）
  panic                                 一键熔断：清空全部设备并断开所有连接

配置与开机自启:
  config [--init | --path]              查看或初始化 Agent 白名单配置
  config files <list|add|remove|clear>  管理远程文件阅读的额外目录白名单
  autostart <on | off | status>         注册/卸载用户态开机自启（无需 sudo）
  menu                                  显式打开交互式引导菜单

全局选项:
  -h, --help                            显示帮助信息
  -v, --version                         显示版本号

常用示例:
  pagt                                  进入交互式引导菜单
  pagt start -d                         后台常驻启动（默认 3100 端口）
  pagt start -d -p 3200 --public https://pa.example.com
  pagt pair                             生成手机扫码配对二维码
  pagt autostart on                     开启开机自启
`.trim();

const SUBCOMMAND_HELP: Record<string, string> = {
  start: `
用法: pagt start [选项]

启动 Pocket Agent 服务（同时支持局域网直连与外层 HTTPS 网关转发）。

选项:
  -p, --port <port>       监听端口（默认: 3100）
  --host <host>           绑定地址（默认: 0.0.0.0）
  --public <url>          外部 HTTPS 网关地址（配置后同时生成局域网 + 网关双二维码）
  -d, --daemon            后台常驻运行（写入 server.pid 与 server.log）
  -h, --help              显示此帮助

示例:
  pagt start
  pagt start -d -p 3100
  pagt start -d --public https://pa.example.com
`.trim(),

  stop: `
用法: pagt stop

优雅停止后台运行的 Pocket Agent 服务并清理 PID/Socket 文件。
`.trim(),

  status: `
用法: pagt status

查看当前服务运行状态、PID、监听端口、实时局域网 IP、已配对设备数与开机自启状态。
`.trim(),

  logs: `
用法: pagt logs [选项]

查看后台服务的运行日志（默认路径 ~/.pocket-agent/data/server.log）。

选项:
  -n, --lines <n>         显示末尾行数（默认: 80）
  -f, --follow            实时持续跟踪最新日志（Ctrl+C 退出）
  --clear                 清空当前日志文件（保留日志句柄不中断写入）
  -h, --help              显示此帮助
`.trim(),

  pair: `
用法: pagt pair

向运行中的服务申请 6 位一次性配对码（120s 有效，错 3 次作废）并打印终端二维码。
自动实时探测当前物理网卡 IP，切换 Wi-Fi 后无需重启服务。
`.trim(),

  list: `
用法: pagt list

列出全部已配对设备的 deviceId、备注名、公钥指纹与最近活跃时间。
`.trim(),

  revoke: `
用法: pagt revoke [deviceId]

从白名单移除指定设备，若服务正在运行则立即断开其连接。
在交互终端下不传 deviceId 时，会自动弹出设备列表供上下键选择。
`.trim(),

  panic: `
用法: pagt panic

危险操作：一键清空全部已配对设备并立即断开所有活跃连接。
`.trim(),

  config: `
用法: pagt config [选项] | pagt config files <子命令>

查看或初始化 Agent 白名单配置（默认 ~/.pocket-agent/agents.config.json），
或管理远程文件阅读器的额外授权目录白名单（~/.pocket-agent/file-access.json）。

选项:
  --path                  仅打印配置文件绝对路径
  --init                  按默认模板重新生成配置文件（会覆盖现有文件）
  -h, --help              显示此帮助

files 子命令:
  files list              列出已授权额外目录（各会话工作区 cwd 始终自动允许）
  files add <dir>         添加允许远程只读的目录（即时热生效）
  files remove <dir|序号> 移除指定白名单目录
  files clear             清空全部额外目录白名单
`.trim(),

  autostart: `
用法: pagt autostart <on | off | status> [选项]

管理用户态开机自启系统服务（macOS LaunchAgent / Linux systemd --user / Windows 登录任务）。

子命令:
  on                      注册开机自启并立即生效
  off                     卸载开机自启配置并停止自启服务
  status                  查看开机自启状态与系统配置文件路径

选项（仅 on 有效）:
  -p, --port <port>       开机自启监听端口（默认: 3100）
  --host <host>           绑定地址（默认: 0.0.0.0）
  --public <url>          外部 HTTPS 网关地址
  -h, --help              显示此帮助
`.trim(),

  menu: `
用法: pagt menu

显式打开交互式引导菜单（等同于在交互终端直接输入 pagt）。
`.trim(),
};

export function printMainHelp(): void {
  console.log(MAIN_HELP);
}

export function printSubcommandHelp(cmd: string): boolean {
  const text = SUBCOMMAND_HELP[cmd];
  if (!text) return false;
  console.log(text);
  return true;
}

export function printVersion(): void {
  console.log(`@ki-studio/pocket-agents (pagt) v${CLI_VERSION}`);
}
