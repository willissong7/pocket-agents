import { detectLanIpv4, normalizePublicEndpoint } from '../config/env.js';
import { FileAccessStore } from '../config/file-access.js';
import type { DeviceRecord } from '../auth/device-store.js';
import type { ServerConfig } from '../config/env.js';
import {
  listPairedDevices,
  loadCliConfig,
  runAutostart,
  runConfig,
  runLogs,
  runPair,
  runPanic,
  runPruneInactive,
  runRevoke,
  runRevokeMany,
  runStart,
  runStatus,
  runStop,
} from './commands.js';
import { getRunningStatus, type RunningServerStatus } from './daemon.js';
import { getAutostartStatus, type AutostartStatus } from './autostart.js';
import { CLI_VERSION } from './help.js';
import {
  readLaunchProfile,
  updateLaunchProfile,
  type LaunchProfile,
} from './launch-profile.js';
import type { InteractivePairOutcome } from './pair-interactive.js';
import {
  ansi,
  askConfirm,
  askText,
  clearScreen,
  getBoxWidth,
  multiSelectMenu,
  renderBox,
  runWithTuiSession,
  selectMenu,
  showLoadingScreen,
  waitAnyKey,
  type TuiMenuItem,
} from './tui.js';

interface MenuSnapshot {
  running: RunningServerStatus;
  devices: DeviceRecord[];
  autostart: AutostartStatus;
  profile: LaunchProfile;
  lanIp?: string;
}

async function loadMenuSnapshot(config: ServerConfig): Promise<MenuSnapshot> {
  const [running, devices, profile] = await Promise.all([
    getRunningStatus(config.dataDir, config.port),
    listPairedDevices(config.dataDir),
    readLaunchProfile(config.dataDir),
  ]);
  return {
    running,
    devices,
    autostart: getAutostartStatus(),
    profile,
    lanIp: detectLanIpv4(),
  };
}

function resolveLaunchSettings(
  snapshot: MenuSnapshot,
  config: ServerConfig,
): { port: number; publicEndpoint?: string } {
  const port = snapshot.running.meta?.port ?? snapshot.profile.port ?? config.port;
  const publicEndpoint =
    snapshot.running.meta?.publicEndpoint ??
    config.explicitPublicEndpoint ??
    snapshot.profile.publicEndpoint;
  return { port, publicEndpoint };
}

function buildHeaderBox(snapshot: MenuSnapshot, config: ServerConfig): string {
  const { running, devices, autostart, lanIp } = snapshot;
  const { port, publicEndpoint } = resolveLaunchSettings(snapshot, config);

  const statusText = running.running
    ? `${ansi.boldGreen('● 运行中')} (PID ${running.meta?.pid ?? '?'} · :${port} · ${running.meta?.mode ?? 'daemon'})`
    : `${ansi.boldRed('○ 未运行')} (默认 :${port})`;
  const autoText = autostart.enabled ? ansi.boldGreen('已开启') : '未开启';
  const publicText = publicEndpoint ? ansi.boldGreen(publicEndpoint) : '未配置';

  const headerLines = [
    `服务状态 : ${statusText}`,
    `局域网IP : ${lanIp ? ansi.boldCyan(`http://${lanIp}:${port}`) : '未检测到物理局域网 IP'}`,
    `自有公网 : ${publicText}`,
    `已绑设备 : ${ansi.boldMagenta(`${devices.length} 台`)}   开机自启 : ${autoText}`,
  ];

  return renderBox(
    `Pocket Agent (pagt v${CLI_VERSION})`,
    headerLines,
    getBoxWidth(),
    ansi.cyan,
  );
}

async function handlePairOutcome(
  outcome: InteractivePairOutcome | null,
  waitHint: string,
): Promise<string | undefined> {
  if (outcome === 'approved') {
    return ansi.boldGreen('✓ 已批准新设备配对并签发通行证');
  }
  if (outcome === 'rejected') {
    return ansi.boldRed('✕ 已拒绝该设备配对请求');
  }
  if (outcome === 'cancelled') {
    return ansi.cyan('ℹ 已取消配对，临时配对码已作废');
  }
  if (outcome === 'expired') {
    return ansi.boldYellow('⏱ 配对等待超时，配对码已自动作废');
  }
  await waitAnyKey(waitHint);
  return undefined;
}

async function applyLaunchConfigAndPair(params: {
  snapshot: MenuSnapshot;
  port: number;
  publicEndpoint?: string;
  waitHint: string;
}): Promise<string | undefined> {
  const { snapshot, port, publicEndpoint, waitHint } = params;
  const wasRunning = snapshot.running.running;
  const currentMode = snapshot.running.meta?.mode ?? 'daemon';

  if (wasRunning) {
    showLoadingScreen('应用接入配置并重启服务', '正在优雅停止旧服务进程...');
    await runStop();
    if (currentMode === 'autostart') {
      showLoadingScreen('应用接入配置并重启服务', '正在更新开机自启服务并拉起...');
      await runAutostart('on', { port, publicEndpoint });
      await new Promise((r) => setTimeout(r, 1200));
      clearScreen();
      const outcome = await runPair();
      return handlePairOutcome(outcome, waitHint);
    }
  } else if (snapshot.autostart.enabled) {
    await runAutostart('on', { port, publicEndpoint }).catch(() => undefined);
  }

  showLoadingScreen('启动后台服务', `正在监听 :${port}${publicEndpoint ? ` · ${publicEndpoint}` : ''}...`);
  clearScreen();
  await runStart({ daemon: true, port, publicEndpoint });
  await waitAnyKey(waitHint);
  return undefined;
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}小时前`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay}天前`;
}

function buildDeviceLines(devices: DeviceRecord[]): string[] {
  if (devices.length === 0) {
    return ['暂无已配对设备。回到主菜单选择接入方式或「快速生成配对二维码」即可绑定。'];
  }
  return devices.map((d, idx) => {
    const ip = d.lastIp ? ansi.cyan(d.lastIp) : 'ip未知';
    const ua = d.userAgent ? ` [${d.userAgent}]` : '';
    const seen = formatRelativeTime(d.lastSeenAt);
    return `${idx + 1}. ${d.deviceName}${ua}  (${d.deviceId})  ${ip}  ${seen}`;
  });
}

export async function runInteractiveRevoke(): Promise<void> {
  await runWithTuiSession(async () => {
    const devices = await listPairedDevices();
    if (devices.length === 0) {
      console.log('当前没有已配对设备。');
      return;
    }

    const headerBox = renderBox('吊销已配对设备', buildDeviceLines(devices), getBoxWidth(), ansi.yellow);
    const selected = await selectMenu({
      headerBox,
      title: '选择要吊销的设备',
      items: [
        ...devices.map((d) => ({
          value: d.deviceId,
          label: `${d.deviceName} (${d.deviceId})`,
          hint: `${d.lastIp ?? 'ip未知'} · ${formatRelativeTime(d.lastSeenAt)}`,
          dotColor: ansi.red,
        })),
        { value: '__cancel__', label: '取消并返回', dotColor: ansi.cyan },
      ],
    });

    if (!selected || selected === '__cancel__') {
      clearScreen();
      console.log('已取消吊销操作。');
      return;
    }

    clearScreen();
    await runRevoke(selected);
  });
}

async function runLanMenu(config: ServerConfig): Promise<void> {
  let lastAction: string | undefined;
  let notice: string | undefined;

  while (true) {
    showLoadingScreen('局域网直连', '正在探测物理网卡与服务状态...');
    const snapshot = await loadMenuSnapshot(config);
    const { port, publicEndpoint } = resolveLaunchSettings(snapshot, config);
    const headerBox = buildHeaderBox(snapshot, config);

    const items: TuiMenuItem[] = snapshot.running.running
      ? [
          {
            value: 'pair_qr',
            label: '生成局域网配对二维码',
            hint: snapshot.lanIp ? `${snapshot.lanIp}:${port}` : `:${port}`,
            dotColor: ansi.boldCyan,
          },
          {
            value: 'set_port',
            label: `修改监听端口并重启（当前 :${port}）`,
            hint: '仅局域网/本地端口',
            dotColor: ansi.boldGreen,
          },
          {
            value: 'stop',
            label: '停止后台服务',
            hint: 'pagt stop',
            dotColor: ansi.boldRed,
          },
          { value: 'back', label: '← 返回主菜单', hint: 'q / Esc', dotColor: ansi.cyan },
        ]
      : [
          {
            value: 'start_now',
            label: `立即启动服务并扫码（监听 :${port}）`,
            hint: '回车直接启动',
            dotColor: ansi.boldGreen,
          },
          {
            value: 'set_port',
            label: `修改监听端口并启动（当前 :${port}）`,
            hint: '1-65535',
            dotColor: ansi.boldCyan,
          },
          { value: 'back', label: '← 返回主菜单', hint: 'q / Esc', dotColor: ansi.cyan },
        ];

    const action = await selectMenu({
      headerBox,
      title: '局域网直连配置（LAN）',
      items,
      initialValue: lastAction,
      notice,
    });

    if (!action || action === 'back') return;
    lastAction = action;
    notice = undefined;

    try {
      if (action === 'pair_qr') {
        showLoadingScreen('生成局域网配对二维码', '正在向本地服务申请一次性配对码...');
        clearScreen();
        notice = await handlePairOutcome(await runPair(), '扫码完成后按任意键返回局域网菜单');
      } else if (action === 'start_now') {
        notice = await applyLaunchConfigAndPair({
          snapshot,
          port,
          publicEndpoint,
          waitHint: '扫码完成后按任意键返回局域网菜单',
        });
      } else if (action === 'set_port') {
        clearScreen();
        console.log(ansi.boldCyan('=== 设置本地监听端口 ==='));
        console.log(ansi.cyan('直接回车保留当前端口；更改后将保存并在本机启动/重启生效。\n'));
        const portStr = await askText('监听端口 (1-65535)', String(port));
        if (portStr === null) continue;
        const portNum = Number(portStr);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          throw new Error(`无效端口号: ${portStr}`);
        }
        await updateLaunchProfile(config.dataDir, { port: portNum });
        notice = await applyLaunchConfigAndPair({
          snapshot,
          port: portNum,
          publicEndpoint,
          waitHint: '端口已生效，扫码后按任意键返回局域网菜单',
        });
      } else if (action === 'stop') {
        showLoadingScreen('停止服务', '正在关闭后台常驻服务...');
        await runStop();
        notice = ansi.boldYellow('✓ 服务已停止');
      }
    } catch (err) {
      notice = ansi.boldRed(`✕ ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

async function runPublicAccessMenu(config: ServerConfig): Promise<void> {
  let lastAction: string | undefined;
  let notice: string | undefined;

  while (true) {
    showLoadingScreen('自有公网接入', '正在检查公网域名与反代配置...');
    const snapshot = await loadMenuSnapshot(config);
    const { port, publicEndpoint } = resolveLaunchSettings(snapshot, config);
    const headerBox = buildHeaderBox(snapshot, config);

    const items: TuiMenuItem[] = [
      {
        value: 'configure_domain',
        label: publicEndpoint
          ? '修改自有公网域名（--public）'
          : '配置自有公网域名并生效（--public）',
        hint: publicEndpoint ?? '如 pa.example.com:28443',
        dotColor: ansi.boldGreen,
      },
      ...(publicEndpoint
        ? [
            {
              value: 'pair_dual',
              label: snapshot.running.running
                ? '生成双二维码（局域网 + 自有公网）'
                : '按公网配置启动并生成双二维码',
              hint: 'pagt pair',
              dotColor: ansi.boldCyan,
            },
            {
              value: 'clear_domain',
              label: '清除自有公网域名（切回纯局域网）',
              hint: '移除 --public',
              dotColor: ansi.boldYellow,
            },
          ]
        : []),
      {
        value: 'guide',
        label: '查看 Caddy / Nginx 反代与子路径要点',
        hint: `转发目标 127.0.0.1:${port}`,
        dotColor: ansi.boldBlue,
      },
      { value: 'back', label: '← 返回主菜单', hint: 'q / Esc', dotColor: ansi.cyan },
    ];

    const action = await selectMenu({
      headerBox,
      title: '自有公网域名配置（Public IP / Reverse Proxy）',
      items,
      initialValue: lastAction,
      notice,
    });

    if (!action || action === 'back') return;
    lastAction = action;
    notice = undefined;

    try {
      if (action === 'configure_domain') {
        clearScreen();
        console.log(ansi.boldCyan('=== 配置自有公网入口（--public） ==='));
        console.log(ansi.cyan('支持独立域名端口（如 pa.example.com:28443）或子路径（如 pa.example.com/pocket-agent）。'));
        console.log(ansi.cyan('不写协议时自动补全 https:// ；留空并回车则取消配置。\n'));

        const raw = await askText('公网网关地址', publicEndpoint ?? '');
        if (raw === null) continue;
        const normalized = normalizePublicEndpoint(raw);
        if (!normalized) {
          notice = ansi.cyan('ℹ 未输入有效域名，保留当前配置');
          continue;
        }

        await updateLaunchProfile(config.dataDir, { port, publicEndpoint: normalized });
        const shouldApplyNow = snapshot.running.running
          ? true
          : await askConfirm('已保存公网域名，是否立即启动服务并生成双二维码？', true);

        if (shouldApplyNow) {
          notice = await applyLaunchConfigAndPair({
            snapshot,
            port,
            publicEndpoint: normalized,
            waitHint: '双二维码已就绪，按任意键返回自有公网菜单',
          });
        } else {
          if (snapshot.autostart.enabled) {
            await runAutostart('on', { port, publicEndpoint: normalized }).catch(() => undefined);
          }
          notice = ansi.boldGreen(`✓ 已保存自有公网地址: ${normalized}`);
        }
      } else if (action === 'pair_dual') {
        if (snapshot.running.running) {
          showLoadingScreen('生成双二维码', '正在生成局域网 + 自有公网双码...');
          clearScreen();
          notice = await handlePairOutcome(await runPair(), '扫码完成后按任意键返回自有公网菜单');
        } else {
          notice = await applyLaunchConfigAndPair({
            snapshot,
            port,
            publicEndpoint,
            waitHint: '扫码完成后按任意键返回自有公网菜单',
          });
        }
      } else if (action === 'clear_domain') {
        await updateLaunchProfile(config.dataDir, { port, publicEndpoint: undefined });
        if (snapshot.autostart.enabled) {
          await runAutostart('on', { port, publicEndpoint: undefined }).catch(() => undefined);
        }
        if (snapshot.running.running) {
          notice = await applyLaunchConfigAndPair({
            snapshot,
            port,
            publicEndpoint: undefined,
            waitHint: '已清除公网域名并重启为纯局域网模式，按任意键返回',
          });
        } else {
          notice = ansi.boldYellow('✓ 已清除自有公网域名配置（已切回纯局域网）');
        }
      } else if (action === 'guide') {
        clearScreen();
        console.log(ansi.boldCyan('=== 自有公网 / 反向代理关键要点 ===\n'));
        console.log(`1. 上游转发目标 : http://127.0.0.1:${port}`);
        console.log('2. 必须开启 WebSocket 升级头 : Upgrade $http_upgrade / Connection "upgrade"');
        console.log('3. 必须透传真实客户端头 : X-Real-IP / X-Forwarded-For / X-Forwarded-Proto');
        console.log('4. 建议关闭响应缓冲并延长空闲超时 : proxy_buffering off / proxy_read_timeout 3600s');
        console.log('5. 子路径挂载（如 /pocket-agent/）：剥离前缀转发即可，服务会自动注入 <base>');
        console.log('\n完整 Nginx / Caddy 模板详见手册：docs/manual/02-public-ip-access.md\n');
        await waitAnyKey('阅读完毕按任意键返回自有公网菜单');
      }
    } catch (err) {
      notice = ansi.boldRed(`✕ ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

async function runDeviceManagementMenu(config: ServerConfig): Promise<void> {
  let lastAction: string | undefined;
  let notice: string | undefined;

  while (true) {
    showLoadingScreen('设备管理', '正在读取已配对设备列表...');
    const devices = await listPairedDevices(config.dataDir);
    const headerBox = renderBox(
      `设备管理 · 当前 ${devices.length} 台`,
      buildDeviceLines(devices),
      getBoxWidth(),
      ansi.magenta,
    );

    const items: TuiMenuItem[] =
      devices.length > 0
        ? [
            {
              value: 'batch_revoke',
              label: '批量勾选吊销设备',
              hint: '空格多选',
              dotColor: ansi.boldYellow,
            },
            {
              value: 'prune_7d',
              label: '清理 7 天未活跃设备',
              hint: '离线清理',
              dotColor: ansi.boldMagenta,
            },
            {
              value: 'prune_30d',
              label: '清理 30 天未活跃设备',
              hint: '离线清理',
              dotColor: ansi.boldBlue,
            },
            {
              value: 'panic',
              label: '一键清空全部设备（熔断）',
              hint: '危险操作',
              dotColor: ansi.boldRed,
            },
            { value: 'back', label: '← 返回主菜单', hint: 'q / Esc', dotColor: ansi.cyan },
          ]
        : [{ value: 'back', label: '← 返回主菜单', hint: 'q / Esc', dotColor: ansi.cyan }];

    const action = await selectMenu({
      headerBox,
      title: '设备管理操作区',
      items,
      initialValue: lastAction,
      notice,
    });

    if (!action || action === 'back') return;
    lastAction = action;
    notice = undefined;

    try {
      if (action === 'batch_revoke') {
        const picked = await multiSelectMenu({
          headerBox,
          title: '勾选要吊销的设备',
          items: devices.map((d) => ({
            value: d.deviceId,
            label: `${d.deviceName} (${d.deviceId})`,
            hint: `${d.lastIp ?? 'ip未知'} · ${formatRelativeTime(d.lastSeenAt)}`,
          })),
        });
        if (picked && picked.length > 0) {
          showLoadingScreen('批量吊销设备', `正在移除并断开 ${picked.length} 台设备...`);
          const count = await runRevokeMany(picked);
          notice = ansi.boldGreen(`✓ 已批量吊销 ${count} 台设备`);
        }
      } else if (action === 'prune_7d') {
        showLoadingScreen('清理离线设备', '正在清理超过 7 天未活跃的设备...');
        const count = await runPruneInactive(7);
        notice =
          count > 0
            ? ansi.boldGreen(`✓ 已清理 ${count} 台超过 7 天未活跃的设备`)
            : ansi.cyan('ℹ 没有超过 7 天未活跃的设备');
      } else if (action === 'prune_30d') {
        showLoadingScreen('清理离线设备', '正在清理超过 30 天未活跃的设备...');
        const count = await runPruneInactive(30);
        notice =
          count > 0
            ? ansi.boldGreen(`✓ 已清理 ${count} 台超过 30 天未活跃的设备`)
            : ansi.cyan('ℹ 没有超过 30 天未活跃的设备');
      } else if (action === 'panic') {
        clearScreen();
        console.log(ansi.boldRed('⚠ 危险操作：一键清空全部设备并立即断开所有手机连接！\n'));
        const confirmed = await askConfirm('确认执行一键熔断？', false);
        if (confirmed) {
          showLoadingScreen('一键熔断', '正在清空全部设备并断开活跃连接...');
          await runPanic();
          notice = ansi.boldYellow('✓ 已执行一键熔断，全部设备已清空');
        } else {
          notice = ansi.cyan('ℹ 已取消熔断操作');
        }
      }
    } catch (err) {
      notice = ansi.boldRed(`✕ ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

async function runServiceControlMenu(
  config: ServerConfig,
): Promise<{ port: number; publicEndpoint?: string } | null> {
  let lastAction: string | undefined;
  let notice: string | undefined;

  while (true) {
    showLoadingScreen('服务控制与自启', '正在读取服务运行状态...');
    const snapshot = await loadMenuSnapshot(config);
    const { port, publicEndpoint } = resolveLaunchSettings(snapshot, config);
    const headerBox = buildHeaderBox(snapshot, config);

    const autostartItem: TuiMenuItem = {
      value: 'toggle_autostart',
      label: snapshot.autostart.enabled
        ? '关闭开机自启（当前：已开启）'
        : `开启开机自启（沿用当前配置 :${port}）`,
      hint: snapshot.autostart.enabled ? 'autostart off' : 'autostart on',
      dotColor: snapshot.autostart.enabled ? ansi.boldYellow : ansi.boldGreen,
    };

    const items: TuiMenuItem[] = snapshot.running.running
      ? [
          { value: 'status', label: '查看详细运行状态', hint: 'pagt status', dotColor: ansi.boldCyan },
          {
            value: 'restart',
            label: '重启后台服务（沿用当前接入配置）',
            hint: publicEndpoint ? `:${port} + 公网` : `:${port}`,
            dotColor: ansi.boldMagenta,
          },
          autostartItem,
          { value: 'logs', label: '查看最近运行日志', hint: 'pagt logs', dotColor: ansi.boldBlue },
          {
            value: 'clear_logs',
            label: '清空当前日志文件',
            hint: 'logs --clear',
            dotColor: ansi.boldYellow,
          },
          { value: 'stop', label: '停止常驻服务', hint: 'pagt stop', dotColor: ansi.boldRed },
          { value: 'back', label: '← 返回主菜单', hint: 'q / Esc', dotColor: ansi.cyan },
        ]
      : [
          {
            value: 'start_daemon',
            label: `启动后台服务（沿用当前配置 :${port}）`,
            hint: 'pagt start -d',
            dotColor: ansi.boldGreen,
          },
          {
            value: 'start_fg',
            label: '调试启动（前台运行，Ctrl+C 停止）',
            hint: 'pagt start',
            dotColor: ansi.boldCyan,
          },
          autostartItem,
          { value: 'logs', label: '查看历史运行日志', hint: 'pagt logs', dotColor: ansi.boldBlue },
          {
            value: 'clear_logs',
            label: '清空历史日志文件',
            hint: 'logs --clear',
            dotColor: ansi.boldYellow,
          },
          { value: 'back', label: '← 返回主菜单', hint: 'q / Esc', dotColor: ansi.cyan },
        ];

    const action = await selectMenu({
      headerBox,
      title: '服务控制与自启（端口与公网域名请前往主菜单 1 / 2 项配置）',
      items,
      initialValue: lastAction,
      notice,
    });

    if (!action || action === 'back') return null;
    lastAction = action;
    notice = undefined;

    try {
      if (action === 'start_daemon' || action === 'restart') {
        notice = await applyLaunchConfigAndPair({
          snapshot,
          port,
          publicEndpoint,
          waitHint: '服务已就绪，按任意键返回服务控制',
        });
      } else if (action === 'start_fg') {
        return { port, publicEndpoint };
      } else if (action === 'toggle_autostart') {
        if (snapshot.autostart.enabled) {
          showLoadingScreen('开机自启', '正在关闭用户态开机自启...');
          await runAutostart('off');
          notice = ansi.boldYellow('✓ 已关闭开机自启');
        } else {
          showLoadingScreen('开机自启', '正在注册用户态开机自启...');
          await runAutostart('on', { port, publicEndpoint });
          notice = ansi.boldGreen(
            `✓ 已开启开机自启 (:${port}${publicEndpoint ? ` · ${publicEndpoint}` : ''})`,
          );
        }
      } else if (action === 'status') {
        showLoadingScreen('运行状态', '正在采集系统与网络详情...');
        clearScreen();
        await runStatus();
        await waitAnyKey('查看完毕按任意键返回服务控制');
      } else if (action === 'logs') {
        clearScreen();
        await runLogs({ lines: 60, follow: false });
        await waitAnyKey('查看完毕按任意键返回服务控制');
      } else if (action === 'clear_logs') {
        await runLogs({ clear: true });
        notice = ansi.boldGreen('✓ 已清空日志文件');
      } else if (action === 'stop') {
        showLoadingScreen('停止服务', '正在关闭后台常驻服务...');
        await runStop();
        notice = ansi.boldYellow('✓ 服务已停止');
      }
    } catch (err) {
      notice = ansi.boldRed(`✕ ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

async function runConfigMenu(
  homeDir: string,
  fileAccessConfigPath?: string,
): Promise<void> {
  const store = new FileAccessStore(
    fileAccessConfigPath ?? `${homeDir}/file-access.json`,
  );
  let notice: string | undefined;

  while (true) {
    showLoadingScreen('配置与白名单', '正在读取文件授权目录列表...');
    const { items } = await store.listDirs();
    const lines = [
      `文件白名单配置: ${store.getPath()}`,
      '说明: 当前会话 cwd 始终自动允许只读；以下为额外授权目录（即时热生效）：',
      ...(items.length === 0
        ? ['  (暂无额外目录)']
        : items.map((item, idx) => `  ${idx + 1}. ${item.dir} ${item.exists ? '' : '[不存在]'}`)),
    ];

    const headerBox = renderBox('配置与文件阅读白名单', lines, getBoxWidth(), ansi.yellow);
    const sub = await selectMenu({
      headerBox,
      title: '选择操作',
      notice,
      items: [
        { value: 'agents', label: '查看 Agent 白名单配置 (agents.config.json)', dotColor: ansi.cyan },
        { value: 'add_dir', label: '添加文件阅读白名单目录', dotColor: ansi.boldGreen },
        ...(items.length > 0
          ? [{ value: 'remove_dir', label: '移除文件阅读白名单目录', dotColor: ansi.red }]
          : []),
        { value: 'back', label: '← 返回主菜单', hint: 'q / Esc', dotColor: ansi.cyan },
      ],
    });

    if (!sub || sub === 'back') return;
    notice = undefined;

    if (sub === 'agents') {
      clearScreen();
      await runConfig({});
      await waitAnyKey('查看完毕按任意键返回');
    } else if (sub === 'add_dir') {
      clearScreen();
      const dir = await askText('请输入要授权只读访问的目录绝对路径');
      if (!dir?.trim()) continue;
      const res = await store.addDir(dir.trim());
      notice = res.added
        ? ansi.boldGreen(`✓ 已添加白名单目录: ${res.normalizedDir}`)
        : ansi.cyan(`ℹ 目录已在白名单中: ${res.normalizedDir}`);
    } else if (sub === 'remove_dir') {
      const target = await selectMenu({
        headerBox,
        title: '选择要移除的白名单目录',
        items: [
          ...items.map((item) => ({
            value: item.dir,
            label: item.dir,
            dotColor: ansi.red,
          })),
          { value: '__cancel__', label: '取消', dotColor: ansi.cyan },
        ],
      });
      if (!target || target === '__cancel__') continue;
      await store.removeDir(target);
      notice = ansi.boldYellow(`✓ 已移除白名单目录: ${target}`);
    }
  }
}

export async function runInteractiveMenu(): Promise<void> {
  const config = loadCliConfig();
  let lastMainAction: string | undefined;
  let notice: string | undefined;

  const pendingForegroundStart = await runWithTuiSession<{
    port: number;
    publicEndpoint?: string;
  } | null>(async () => {
    while (true) {
      const snapshot = await loadMenuSnapshot(config);
      const { running, devices, autostart } = snapshot;
      const { port, publicEndpoint } = resolveLaunchSettings(snapshot, config);
      const headerBox = buildHeaderBox(snapshot, config);

      const items: TuiMenuItem[] = [
        {
          value: 'lan',
          label: '局域网直连（本机端口 / 启停 / 局域网扫码）',
          hint: running.running ? `运行中 :${port}` : `端口 :${port}`,
          dotColor: running.running ? ansi.boldGreen : ansi.boldCyan,
        },
        {
          value: 'public',
          label: '自有公网（域名 --public / 反代指引 / 双码）',
          hint: publicEndpoint ?? '未配置',
          dotColor: publicEndpoint ? ansi.boldGreen : ansi.boldCyan,
        },
        {
          value: 'pair',
          label: running.running ? '快速生成配对二维码' : '一键按当前配置启动并扫码',
          hint: running.running ? 'pagt pair' : `:${port}${publicEndpoint ? ' + 公网' : ''}`,
          dotColor: ansi.boldCyan,
        },
        {
          value: 'devices',
          label: `设备管理（当前 ${devices.length} 台）`,
          hint: '查看 IP / 批量吊销',
          dotColor: ansi.boldMagenta,
        },
        {
          value: 'service',
          label: '服务控制与自启（启停 / 自启 / 日志 / 状态）',
          hint: `${running.running ? '运行中' : '未运行'} · 自启${autostart.enabled ? '已开' : '未开'}`,
          dotColor: ansi.boldBlue,
        },
        {
          value: 'config',
          label: '配置与文件阅读白名单',
          hint: 'pagt config / files',
          dotColor: ansi.boldYellow,
        },
        { value: 'exit', label: '退出控制台', hint: 'q / Esc', dotColor: ansi.red },
      ];

      const action = await selectMenu({
        headerBox,
        title: '主菜单（两种接入模式请直接点 1 / 2 进入配置）',
        items,
        initialValue: lastMainAction,
        notice,
        footerHint: '快捷键：↑/↓ 移动  ·  数字键 1-7 直达  ·  Enter 确认  ·  q / Esc 退出',
      });

      if (!action || action === 'exit') {
        clearScreen();
        console.log('已退出 Pocket Agent 控制台。');
        return null;
      }

      lastMainAction = action;
      notice = undefined;

      try {
        if (action === 'lan') {
          await runLanMenu(config);
        } else if (action === 'public') {
          await runPublicAccessMenu(config);
        } else if (action === 'pair') {
          if (running.running) {
            showLoadingScreen('生成配对二维码', '正在申请一次性配对码...');
            clearScreen();
            notice = await handlePairOutcome(await runPair(), '扫码完成后按任意键返回主菜单');
          } else {
            notice = await applyLaunchConfigAndPair({
              snapshot,
              port,
              publicEndpoint,
              waitHint: '扫码完成后按任意键返回主菜单',
            });
          }
        } else if (action === 'devices') {
          await runDeviceManagementMenu(config);
        } else if (action === 'service') {
          const fgRequest = await runServiceControlMenu(config);
          if (fgRequest) return fgRequest;
        } else if (action === 'config') {
          await runConfigMenu(config.homeDir, config.fileAccessConfigPath);
        }
      } catch (err) {
        notice = ansi.boldRed(`✕ ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  });

  if (pendingForegroundStart) {
    clearScreen();
    await runStart({
      daemon: false,
      port: pendingForegroundStart.port,
      publicEndpoint: pendingForegroundStart.publicEndpoint,
    });
  }
}
