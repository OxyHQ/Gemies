import type { ToolExecutionOptions } from 'ai';

/** Oxy's catalog builder supplies its own read annotation. */
export function declareReadOnly<T extends object>(tool: T): T {
  return declareToolEffect(tool, 'read');
}

/**
 * Tools built from an Oxy app catalog (`lib/tools/oxy-services.ts`).
 *
 * Oxy authorizes calls on the app side. Gemies applies its action policy first.
 */
const declaredOxyApp = new WeakSet<object>();

export function declareOxyAppTool<T extends object>(tool: T): T {
  declaredOxyApp.add(tool);
  return tool;
}

export function isOxyAppTool(tool: object): boolean {
  return declaredOxyApp.has(tool);
}

const approvalTargets = new WeakMap<object, TargetResolver>();

export function bindApprovalTarget<T extends object>(tool: T, resolve: TargetResolver): T {
  approvalTargets.set(tool, resolve);
  return tool;
}

export function approvalTargetOf(tool: object, args: Args, invocation?: ToolExecutionOptions) {
  return approvalTargets.get(tool)?.(args, invocation);
}

/** MCP's cached definitions must never capture a particular run's policy or credentials. */
export function copyToolEffects<T extends object>(tool: T): T {
  return inheritToolEffects(tool, { ...tool });
}

/** Result and routing wrappers carry the source's full effect and target. */
export function inheritToolEffects<T extends object>(source: object, wrapper: T): T {
  const target = approvalTargets.get(source);
  if (isOxyAppTool(source)) declareOxyAppTool(wrapper);
  if (target) bindApprovalTarget(wrapper, target);
  const metadata = effects.get(source);
  if (metadata) effects.set(wrapper, metadata);
  return wrapper;
}

export type ToolEffect =
  | 'read'
  | 'internal'
  | 'reversible'
  | 'background'
  | 'blocked'
  | 'outgoing'
  | 'spend'
  | 'unknown';

type Args = Record<string, unknown>;
type TargetResolver = (
  args: Args,
  invocation?: ToolExecutionOptions,
) => string | undefined | Promise<string | undefined>;
export interface ToolEffectContext {
  approvals?: boolean;
  attended?: boolean;
  invocation?: ToolExecutionOptions;
}
type EffectDeclaration =
  | ToolEffect
  | ((args: Args, context: ToolEffectContext) => ToolEffect | Promise<ToolEffect>);
interface EffectMetadata {
  effect: EffectDeclaration;
  connector?: string;
  catalogDefinition?: unknown;
  recipient?: TargetResolver;
}

const effects = new WeakMap<object, EffectMetadata>();

export function declareToolEffect<T extends object>(
  tool: T,
  effect: EffectDeclaration,
  details?: Omit<EffectMetadata, 'effect'>,
): T {
  effects.set(tool, { effect, ...details });
  return tool;
}

export function toolEffectOf(tool: object) {
  return effects.get(tool);
}

export async function resolveToolEffect(
  tool: object,
  args: Args,
  context: ToolEffectContext = {},
): Promise<ToolEffect> {
  const declaration = toolEffectOf(tool)?.effect;
  return typeof declaration === 'function'
    ? declaration(args, context)
    : (declaration ?? 'unknown');
}

export function memoryEffect({ action }: Args): ToolEffect {
  if (action === 'read' || action === 'list') return 'read';
  return action === 'forget' ? 'internal' : 'reversible';
}

export function computerCommandEffect({ background }: Args): ToolEffect {
  return background === true ? 'background' : 'internal';
}

export function browserClickEffect(_args: Args, context: ToolEffectContext): ToolEffect {
  return context.approvals ? 'blocked' : 'internal';
}

export function browserTypingEffect(_args: Args, context: ToolEffectContext): ToolEffect {
  return context.approvals ? 'blocked' : context.attended ? 'internal' : 'background';
}

export function browserKeyEffect(args: Args, context: ToolEffectContext): ToolEffect {
  return context.approvals || args.key === 'Enter'
    ? browserTypingEffect(args, context)
    : 'internal';
}
