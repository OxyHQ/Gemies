/**
 * The schema drizzle is handed, and the single place a new table must be
 * registered. `drizzle.config.ts` and `createDatabase()` both read this, so a
 * table missing from here exists in TypeScript and in no migration.
 */

export * from './agents';
export * from './agent-sessions';
export * from './agent-runtime';
export * from './agent-memories';
export * from './agents-support';
export * from './agency';
export * from './billing';
export * from './bots';
export * from './chat';
export * from './context-graph';
export * from './event-stream-entries';
export * from './integrations';
export * from './leases';
export * from './library';
export * from './memory';
export * from './moderation';
export * from './notifications';
export * from './organizations';
export * from './proactive';
export * from './skills';
export * from './speech';
export * from './telemetry';
export * from './usage';
export * from './voice';
export * from './calls';

export * from './credit-fallback';
export * from './credit-operations';
export * from './credit-packs';

export * from './product-credit-allocations';
export * from './oxy-files';
export * from './chat-turn-controls';
export * from './chat-host-results';
export * from './external-agents';
export * from './external-approvals';
export * from './external-checkpoints';
export * from './spaces';

export * from './agent-work';
export * from './message-reactions';
export * from './realtime';
export * from './collections';

export * from './channel-bindings';
export * from './channel-replies';
export * from './action-approvals';
export * from './mobile-devices';
export * from './command-receipts';
export * from './effect-outbox';
export * from './usage-limit-waits';
export * from './support';
