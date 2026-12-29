import { runCli } from '@pocket-agent/server/cli';

process.env.POCKET_AGENT_CLI_MODE = '1';

void runCli().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
