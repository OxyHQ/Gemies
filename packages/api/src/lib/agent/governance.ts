import type { ToolEffect } from './tool-effects.js';
import type { AppCapabilityCatalog } from '@oxy.so/contracts';
import { sanitizeOxyToolNamePart } from '../tools/oxy-tool-names.js';
import { getDb } from '../../db/index.js';
import { insertRollbackRecord } from '../../db/agents/rollbackRecordRepository.js';
import { autonomyFlags } from '../autonomy/flags.js';

type RiskLevel = 'R0' | 'R1' | 'R2' | 'R3' | 'requires_approval';

type CatalogTool = AppCapabilityCatalog['tools'][number];
type OxyToolEffect = Pick<CatalogTool, 'effect' | 'capabilityPackage'>;

export function catalogEffect(definition: OxyToolEffect): ToolEffect {
  if (definition.effect === 'financial' || definition.capabilityPackage === 'finance')
    return 'spend';
  if (
    definition.effect === 'external' ||
    ['publish', 'communicate'].includes(definition.capabilityPackage)
  ) {
    return 'outgoing';
  }
  if (definition.effect === 'read') return 'read';
  return definition.effect === 'write' ? 'internal' : 'unknown';
}

/** The Oxy builder encodes exact registry keys in tool names. Names only locate the definition. */
export function oxyToolEffects(catalogs: readonly AppCapabilityCatalog[]) {
  const effects = new Map<
    string,
    { effect: ToolEffect; connector: string; catalogDefinition: CatalogTool } | null
  >();
  for (const catalog of catalogs) {
    for (const tool of catalog.tools) {
      const key = `${sanitizeOxyToolNamePart(catalog.appId)}__${sanitizeOxyToolNamePart(tool.name)}`;
      effects.set(
        key,
        effects.has(key)
          ? null
          : { effect: catalogEffect(tool), connector: catalog.appId, catalogDefinition: tool },
      );
    }
  }
  return (name: string) => effects.get(name.replace(/^(?:oxy|self)_/, '')) ?? undefined;
}

export interface ActionRisk {
  riskLevel: RiskLevel;
  reason: string;
  reversible: boolean;
  externalImpact: boolean;
}

/**
 * Irreversible operations, matched only in the arguments that carry a command
 * or a query — what an MCP server or connector would run on the agent's behalf.
 *
 * Scanning every string argument blocked a file whose content said "format"
 * and a web search for "truncate".
 */
const DESTRUCTIVE_TOKENS = [
  /\brm\s+-rf\b/i,
  /\bdel\s+\/f\b/i,
  /\bmkfs\b/i,
  /\b(?:shutdown|reboot)\b/i,
  /\bdrop\s+(?:database|schema|table)\b/i,
  /\btruncate\s+table\b/i,
  /\bdelete\s+from\b/i,
];

const COMMAND_ARGUMENTS = ['command', 'cmd', 'script', 'sql', 'query', 'statement'];

function hasDestructivePayload(args: Record<string, unknown>): boolean {
  const values = COMMAND_ARGUMENTS.map((key) => args[key])
    .filter((value): value is string => typeof value === 'string')
    .join('\n');

  return DESTRUCTIVE_TOKENS.some((pattern) => pattern.test(values));
}

export function classifyActionRisk(
  effect: ToolEffect | undefined,
  args: Record<string, unknown>,
  options: { catalog?: boolean; approvals?: boolean } = {},
): ActionRisk {
  if (effect === 'read') {
    return {
      riskLevel: 'R0',
      reason: 'Declared read-only action',
      reversible: false,
      externalImpact: false,
    };
  }
  if (effect === 'blocked') {
    return {
      riskLevel: 'R3',
      reason:
        'The browser input has no verifiable draft. Ask the person to take control of the browser.',
      reversible: false,
      externalImpact: true,
    };
  }
  if (!options.catalog && hasDestructivePayload(args)) {
    return {
      riskLevel: 'R3',
      reason: 'Destructive or irreversible operation blocked by policy',
      reversible: false,
      externalImpact: false,
    };
  }
  if (effect === 'internal' || effect === 'reversible') {
    return {
      riskLevel: 'R1',
      reason: 'Declared internal action',
      reversible: effect === 'reversible',
      externalImpact: false,
    };
  }
  if (effect === 'background') {
    return {
      riskLevel: 'R2',
      reason: 'An unobserved background process in the networkless sandbox',
      reversible: false,
      externalImpact: false,
    };
  }
  if (options.approvals === false) {
    return {
      riskLevel: options.catalog ? 'R1' : 'R2',
      reason: options.catalog
        ? 'An Oxy app effect, authorized by Oxy per call'
        : 'External or unclassified action, executed and flagged',
      reversible: false,
      externalImpact: true,
    };
  }
  return {
    riskLevel: 'requires_approval',
    reason: 'This action requires the person’s approval',
    reversible: false,
    externalImpact: true,
  };
}

export async function createRollbackRecord(params: {
  userId: string;
  sessionId: string;
  toolName: string;
  args: Record<string, unknown>;
  beforeState?: Record<string, unknown>;
  afterState?: Record<string, unknown>;
  diff?: string;
  rollbackAction?: Record<string, unknown>;
}): Promise<void> {
  if (!autonomyFlags.rollbackEnabled) return;

  const expiryMinutes = Math.max(5, Number(process.env.AUTONOMY_ROLLBACK_WINDOW_MINUTES || 30));
  const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);

  await insertRollbackRecord(getDb(), {
    oxyUserId: params.userId,
    sessionId: params.sessionId,
    toolName: params.toolName,
    riskLevel: 'R1',
    args: params.args,
    ...(params.beforeState === undefined ? {} : { beforeState: params.beforeState }),
    ...(params.afterState === undefined ? {} : { afterState: params.afterState }),
    ...(params.diff === undefined ? {} : { diff: params.diff }),
    ...(params.rollbackAction === undefined ? {} : { rollbackAction: params.rollbackAction }),
    status: 'open',
    expiresAt,
    executedAt: new Date(),
  });
}
