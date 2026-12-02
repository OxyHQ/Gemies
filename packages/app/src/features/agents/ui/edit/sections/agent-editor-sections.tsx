import { AgentChannelBindingsSection } from '@/features/agents/ui/edit/sections/agent-channel-bindings-section';
import { AgentApprovalSettings } from './agent-approval-settings';
import { AgentAccountsSection } from '@/features/agents/ui/edit/sections/agent-accounts-section';
import { AgentConnectorsSection } from '@/features/agents/ui/edit/sections/agent-connectors-section';
import { AgentHearsSection } from '@/features/agents/ui/edit/sections/agent-hears-section';
import { AgentInboxSection } from '@/features/agents/ui/edit/sections/agent-inbox-section';
import { AgentMemorySection } from '@/features/agents/ui/edit/sections/agent-memory-section';
import { AgentTelegramBotSection } from '@/features/agents/ui/edit/sections/agent-telegram-bot-section';
import { AgentWorkSection } from '@/features/agents/ui/edit/sections/agent-work-section';
import type { AvatarCharacter } from '@oxy.so/bloom/agent-avatar';

/**
 * What an agent HAS beyond who it is, as the cards below the editor's details card: how it works
 * on its own, which of the person's WhatsApp and Telegram accounts it may use (ADR 0035 as amended;
 * the accounts themselves are connected in Settings), its own Telegram bot (ADR 0037), the
 * connectors (Notion, Linear…) it may use, what it hears about, what waits in its inbox and what it
 * remembers about the person.
 *
 * A gemie with no Oxy account (an external agent, ADR 0036) has only what needs none: the connectors
 * it may use (ADR 0039), and action approval for Gemies tools. The rest is Gemies' runtime, which it never
 * enters.
 */
export function AgentEditorSections({
  agentId,
  name,
  look,
  hasAccount,
}: {
  agentId: string;
  name: string;
  /** Its character and colour, which its Telegram bot takes as its picture. */
  look: { character: AvatarCharacter; color: string | null };
  /** Whether the gemie IS an Oxy account. */
  hasAccount: boolean;
}) {
  if (!hasAccount)
    return (
      <>
        <AgentApprovalSettings agentId={agentId} />
        <AgentConnectorsSection agentId={agentId} name={name} />
      </>
    );
  return (
    <>
      <AgentWorkSection agentId={agentId} name={name} />
      <AgentApprovalSettings agentId={agentId} />
      <AgentAccountsSection agentId={agentId} name={name} />
      <AgentTelegramBotSection agentId={agentId} name={name} look={look} />
      <AgentChannelBindingsSection key={agentId} agentId={agentId} />
      <AgentConnectorsSection agentId={agentId} name={name} />
      <AgentHearsSection agentId={agentId} name={name} />
      <AgentInboxSection agentId={agentId} name={name} />
      <AgentMemorySection agentId={agentId} name={name} />
    </>
  );
}
