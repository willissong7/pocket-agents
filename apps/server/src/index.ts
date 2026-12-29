import { startPocketAgentServer } from './server-runner.js';

void startPocketAgentServer().catch((err) => {
  console.error(err);
  process.exit(1);
});
