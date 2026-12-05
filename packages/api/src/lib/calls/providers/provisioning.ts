import { CallRefusal } from '../../../domain/call.js';
import type { NumberProvisioning } from './types.js';

/** The hooks every provider has until somebody with the authority to spend decides otherwise. */
export const refusedProvisioning: NumberProvisioning = {
  async request() {
    throw new CallRefusal(
      'not_enabled',
      'Gemies phone lines are added by hand; nothing requests one.',
    );
  },
  async release() {
    throw new CallRefusal(
      'not_enabled',
      'Gemies phone lines are removed by hand; nothing releases one.',
    );
  },
};
