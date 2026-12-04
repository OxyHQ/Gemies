#!/usr/bin/env node
// Serve a coding-agent CLI to Gemies as one of the person's gemies (Gemies ADR 0030, 0038, 0043).
// No sign-in: the pairing code is the authorisation. The daemon runs as a per-user service.
import { createRequire } from 'node:module';
import { Command, InvalidArgumentError } from 'commander';
import { DEFAULT_LOG_LINES } from './external/logs.js';
import { allow, connect, consent, disconnect, egress, logs, serve, status } from './connect.js';

const require = createRequire(import.meta.url);
const { version: VERSION } = require('../package.json') as { version: string };

function parseLines(value: string): number {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1) {
    throw new InvalidArgumentError('Give a whole number of lines, 1 or more.');
  }
  return count;
}

const program = new Command();

program
  .name('gemies')
  .description('Gemies on your computer: connect Claude Code, Codex or OpenCode to Gemies')
  .version(VERSION);

program
  .command('connect [code]')
  .description(
    'Connect Claude Code, Codex or OpenCode to Gemies as one of your gemies, and keep it connected as a background service that starts at login. With a code from Gemies (Settings → Connect external Gemie) it pairs this machine; without one it reinstalls the service for the agents already paired here.',
  )
  .option(
    '--cli <cli>',
    'Serve only this CLI (claude, codex, opencode, chatgpt, or network). Without it, every coding CLI installed here is paired; chatgpt and network are never picked for you. network connects this computer only to carry your gemies’ browser',
  )
  .option(
    '--model <id>',
    'With --cli chatgpt: the ChatGPT model to use (default: the first one your plan lists)',
  )
  .option(
    '--agent <id>',
    'With --cwd, --write or --read-only and no code: change only this paired agent',
  )
  .option('--cwd <dir>', 'Working directory the agent runs in (default: the current one)')
  .option(
    '--write',
    'Let a coding agent (Claude Code, Codex, OpenCode) edit files in the working directory. Without it a new pairing is read-only; an agent already paired keeps what it had',
  )
  .option(
    '--read-only',
    'Do not let the agent change anything (the default for a new pairing; kept so older scripts still work)',
  )
  .option(
    '--no-service',
    'Do not install the background service: connect only while `gemies serve` runs',
  )
  .action(async (code: string | undefined, options) => {
    await connect(code, options, VERSION);
  });

program
  .command('status')
  .description('Show the background service, the agents it serves and its last log lines')
  .action(async () => {
    await status();
  });

program
  .command('logs')
  .description("Show the end of the daemon's log (works with no service installed)")
  .option('-f, --follow', 'Keep printing new lines until interrupted')
  .option('-n, --lines <count>', 'How many lines to show', parseLines, DEFAULT_LOG_LINES)
  .action(async (options: { follow?: boolean; lines: number }) => {
    await logs(options);
  });

program
  .command('disconnect')
  .description('Stop and remove the background service')
  .option('--forget', 'Also forget the agents paired on this machine and their credentials')
  .action(async (options) => {
    await disconnect(options);
  });

program
  .command('consent')
  .description(
    'Whether your own ChatGPT plan may answer your own Gemies turns on this computer. With --revoke it stops at once; with --grant it asks again',
  )
  .option('--revoke', 'Stop ChatGPT answering your Gemies turns here (also tells Gemies)')
  .option('--grant', 'Say yes again after a revoke or a change of the consent text')
  .action(async (options: { revoke?: boolean; grant?: boolean }) => {
    await consent(options);
  });

program
  .command('egress [action]')
  .description(
    "Route your gemies' browser traffic through this computer: `on` asks you first, `off` stops it at once, `status` (the default) shows where it stands. It must also be on in Gemies Settings",
  )
  .action(async (action: string | undefined) => {
    await egress(action);
  });

program
  .command('allow [folder]')
  .description(
    'Allow sessions opened from Gemies to work in a folder and everything under it. Gemies only asks for a folder; this computer decides. Without a folder, lists the allowed ones.',
  )
  .option('--remove', 'Stop allowing the folder')
  .action((folder: string | undefined, options) => {
    allow(folder, options);
  });

// What the service runs; typed only after `connect --no-service`.
program
  .command('serve', { hidden: true })
  .description('Serve every agent paired on this machine (run by the background service)')
  .action(async () => {
    await serve(VERSION);
  });

program.parse();
