import type { GemieSystemCallAdapter } from '@gemies/sdk';

/** Browsers keep the call in the chat; the installed app also registers it with the OS. */
export const systemCalls: GemieSystemCallAdapter | undefined = undefined;
