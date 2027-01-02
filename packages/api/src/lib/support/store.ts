/** Where support keeps its tickets and its audit trail. */
import { getDb } from '../../db/index.js';
import { createSupportTicket, insertSupportAuditLog } from '../../db/support/supportRepository.js';
import type { SupportStore } from './tools.js';

export function databaseSupportStore(): SupportStore {
  return {
    createTicket: (ticket, transcript, audit) =>
      createSupportTicket(getDb(), ticket, transcript, audit),
    audit: (entry) => insertSupportAuditLog(getDb(), entry),
  };
}
