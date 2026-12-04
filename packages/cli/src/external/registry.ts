import { claudeRuntime } from './claude.js';
import { codexRuntime } from './codex.js';
import { opencodeRuntime } from './opencode.js';
import type { ExternalCli, ExternalRuntime } from './types.js';

export function runtimeFor(cli: ExternalCli, command?: string): ExternalRuntime {
  switch (cli) {
    case 'claude':
      return claudeRuntime(command);
    case 'codex':
      return codexRuntime(command);
    case 'opencode':
      return opencodeRuntime(command);
    case 'chatgpt':
      // Served by the ChatGPT relay (`chatgpt-turn` frames), never by a coding runtime.
      return {
        resumes: false,
        run: () => Promise.reject(new Error('ChatGPT answers chatgpt-turn frames only')),
      };
    case 'network':
      // Carries browser traffic and nothing else (Gemies ADR 0053).
      return {
        resumes: false,
        run: () => Promise.reject(new Error('This connection takes no turns')),
      };
  }
}
