#!/usr/bin/env node
import readline from 'node:readline';

const cyan = (s) => `\x1b[36m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const amber = (s) => `\x1b[33m${s}\x1b[0m`;
const rose = (s) => `\x1b[31m${s}\x1b[0m`;
const muted = (s) => `\x1b[90m${s}\x1b[0m`;

console.log(muted(`$ codex --cwd ${process.cwd()}`));
console.log(`${cyan('[codex]')} Analyzing workspace structure...`);

setTimeout(() => {
  console.log(`${green('✓')} Checked challenge-store.ts (+14 / -9)`);
  console.log(`${green('✓')} Updated auth.test.ts (4 assertions)`);
  console.log(muted('Running: pnpm --filter @pocket-agent/server test'));
  console.log(`${amber('? Allow command: rm -rf apps/server/src/legacy-auth && pnpm test [Y/n]')}`);
}, 350);

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

rl.on('line', (line) => {
  const input = line.trim();
  if (!input) return;

  if (/^y(es)?$/i.test(input)) {
    console.log(`${green('✓')} Approved. Executing legacy cleanup and running test suite...`);
    setTimeout(() => {
      console.log(`${green('PASS')} src/auth/challenge-store.test.ts (18ms)`);
      console.log('Waiting for input >');
    }, 250);
    return;
  }

  if (/^n(o)?$/i.test(input)) {
    console.log(`${rose('✕')} Rejected command. Skipping cleanup.`);
    console.log('Waiting for input >');
    return;
  }

  if (input === 'trigger-approval') {
    console.log(`${amber('? Allow command: pnpm db:migrate --force [Y/n]')}`);
    return;
  }

  if (input === 'trigger-error') {
    console.log(`${rose('Error: Simulated build failure (exit code 1)')}`);
    return;
  }

  console.log(`${cyan('[sandbox]')} Received instruction: ${input}`);
  console.log(`${green('✓')} Processed "${input}"`);
  console.log('Waiting for input >');
});

process.on('SIGINT', () => {
  console.log(`\n${amber('^C Received SIGINT')}`);
  console.log('Waiting for input >');
});
