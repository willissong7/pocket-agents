import {
  runAutostart,
  runConfig,
  runConfigFiles,
  runList,
  runLogs,
  runPair,
  runPanic,
  runRevoke,
  runServe,
  runStart,
  runStatus,
  runStop,
  type StartFlagOptions,
} from './commands.js';
import { printMainHelp, printSubcommandHelp, printVersion } from './help.js';
import { runInteractiveMenu, runInteractiveRevoke } from './menu.js';

function parseStartFlags(args: string[]): StartFlagOptions {
  const opts: StartFlagOptions = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '-d' || arg === '--daemon') {
      opts.daemon = true;
    } else if ((arg === '-p' || arg === '--port') && args[i + 1]) {
      const port = Number(args[i + 1]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`无效端口号: ${args[i + 1]}`);
      }
      opts.port = port;
      i += 1;
    } else if (arg === '--host' && args[i + 1]) {
      opts.host = args[i + 1];
      i += 1;
    } else if (arg === '--public' && args[i + 1]) {
      opts.publicEndpoint = args[i + 1];
      i += 1;
    }
  }
  return opts;
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const [command, ...rest] = argv;

  if (!command) {
    if (process.stdin.isTTY && process.stdout.isTTY) {
      await runInteractiveMenu();
    } else {
      printMainHelp();
    }
    return;
  }

  if (command === '-h' || command === '--help' || command === 'help') {
    const target = rest[0];
    if (target && printSubcommandHelp(target)) return;
    printMainHelp();
    return;
  }

  if (command === '-v' || command === '--version') {
    printVersion();
    return;
  }

  if (rest.includes('-h') || rest.includes('--help')) {
    if (!printSubcommandHelp(command)) {
      printMainHelp();
    }
    return;
  }

  switch (command) {
    case 'menu':
    case 'ui':
      if (process.stdin.isTTY && process.stdout.isTTY) {
        await runInteractiveMenu();
      } else {
        printMainHelp();
      }
      break;
    case 'start':
      await runStart(parseStartFlags(rest));
      break;
    case 'serve': {
      const opts = parseStartFlags(rest);
      const mode = rest.includes('--autostart-child') ? 'autostart' : 'daemon';
      await runServe({ ...opts, mode });
      break;
    }
    case 'stop':
      await runStop();
      break;
    case 'status':
      await runStatus();
      break;
    case 'logs': {
      let lines = 80;
      let follow = false;
      let clear = false;
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i] === '-f' || rest[i] === '--follow') follow = true;
        if (rest[i] === '--clear') clear = true;
        if ((rest[i] === '-n' || rest[i] === '--lines') && rest[i + 1]) {
          lines = Math.max(1, Number(rest[i + 1]) || 80);
          i += 1;
        }
      }
      await runLogs({ lines, follow, clear });
      break;
    }
    case 'pair':
      await runPair({ noWait: rest.includes('--no-wait') });
      break;
    case 'list':
    case 'devices':
      await runList();
      break;
    case 'revoke': {
      const targetId = rest[0];
      if (targetId) {
        await runRevoke(targetId);
      } else if (process.stdin.isTTY && process.stdout.isTTY) {
        await runInteractiveRevoke();
      } else {
        console.error('用法: pagt revoke <deviceId>');
        process.exitCode = 1;
      }
      break;
    }
    case 'panic':
      await runPanic();
      break;
    case 'config':
      if (rest[0] === 'files') {
        await runConfigFiles(rest.slice(1));
      } else {
        await runConfig({
          init: rest.includes('--init'),
          pathOnly: rest.includes('--path'),
        });
      }
      break;
    case 'autostart': {
      const sub = rest[0];
      if (sub !== 'on' && sub !== 'off' && sub !== 'status') {
        printSubcommandHelp('autostart');
        process.exitCode = 1;
        return;
      }
      await runAutostart(sub, parseStartFlags(rest.slice(1)));
      break;
    }
    default:
      console.error(`未知命令: ${command}\n运行 "pagt --help" 查看可用命令，或直接输入 "pagt" 打开交互式菜单。`);
      process.exitCode = 1;
  }
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  (process.argv[1].endsWith('cli/index.ts') || process.argv[1].endsWith('cli/index.js'));

if (isDirectEntry) {
  void runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
