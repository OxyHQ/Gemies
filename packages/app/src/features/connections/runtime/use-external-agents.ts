import apiClient from '@/shared/api/client';
import { API_ROUTES } from '@/shared/api/routes';
import { queryKeys } from '@/shared/api/query-keys';
import { useOxy } from '@oxy.so/services/ui/client';
import { refreshMyAgents } from '@/shared/api/account-data';
import { useStore, withStore } from '@oxy.so/bloom-data';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

type CodingCli = 'claude' | 'codex' | 'opencode';
type ExternalCli = CodingCli | 'chatgpt';

/** What the person agreed to for background use of their ChatGPT plan, and when (ADR 0047). */
export interface ChatgptConsent {
  active: boolean;
  version: string;
  at: string;
}

/**
 * One connection from the person's computer, and whether that computer is reachable right now. A
 * coding-agent CLI is a gemie; a `chatgpt` one is not (ADR 0047): it has no gemie, so it is listed
 * apart (`chatgptLinks`) and never reaches the gemie lists.
 */
export interface ExternalAgent {
  agentId: string;
  cli: ExternalCli;
  hostName: string;
  machineId?: string | null;
  online: boolean;
  createdAt: string;
  lastConnectedAt: string | null;
  /** Only a `chatgpt` link has one: `null` until the daemon recorded it. */
  consent?: ChatgptConsent | null;
}

/**
 * One of the person's computers as their gemies' browser could leave through it (ADR 0053): whether
 * it is connected, whether it has allowed that itself, and the person's own switch.
 */
export interface EgressComputer {
  computerId: string;
  hostName: string;
  /** Connected only for this: it has no gemie, and is disconnected from here. */
  networkOnly: boolean;
  agentIds: string[];
  online: boolean;
  allowedOnComputer: boolean;
  egress: { active: boolean; at: string | null };
}

/**
 * The wording of the consent this app shows (`settings.connections.egress.consent`). Mirrors the
 * API's `EGRESS_CONSENT_VERSION`; a server that asks for newer wording refuses this one.
 */
export const EGRESS_CONSENT_VERSION = '2026-12-04.1';

/** `GET /agents/external`: the links, the computers, and whether the ChatGPT relay is on (ADR 0047). */
interface ExternalAgentsList {
  agents: ExternalAgent[];
  chatgptRelay: { enabled: boolean };
  /** `null`: this server does not offer routing. */
  computers: EgressComputer[] | null;
}

/** A connection that is not a gemie: the one-line command to run on that computer. */
type PairingKind = 'chatgpt' | 'network';

/**
 * A single-use code and the text to paste into the agent. The code is the whole authorisation: the
 * agent that runs it signs in to nothing (ADR 0038). `agentId` is set when it reconnects that agent.
 */
export interface PairingInvite {
  code: string;
  expiresAt: string;
  prompt: string;
  agentId?: string;
}

const EMPTY: ExternalAgent[] = [];
const NO_LIST: ExternalAgentsList = {
  agents: EMPTY,
  chatgptRelay: { enabled: false },
  computers: null,
};

/** A pairing code, and whether its deadline has passed (the section then offers a new one). */
function useInvite() {
  const [invite, setInvite] = useState<PairingInvite | null>(null);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!invite) return;
    const left = Date.parse(invite.expiresAt) - Date.now();
    setExpired(left <= 0);
    if (left <= 0) return;
    const timer = setTimeout(() => setExpired(true), left);
    return () => clearTimeout(timer);
  }, [invite]);
  return [invite, expired, setInvite] as const;
}

export function useExternalAgents(locale: string) {
  const { isAuthenticated, canUsePrivateApi } = useOxy();
  const queryClient = useQueryClient();
  const store = useStore();
  const [invite, inviteExpired, setInvite] = useInvite();
  const [chatgptInvite, chatgptInviteExpired, setChatgptInvite] = useInvite();
  const [networkInvite, networkInviteExpired, setNetworkInvite] = useInvite();
  /**
   * Read when the section opens, never on a timer (it polled every 6 s while open). A computer
   * coming online or going away is the `presence` signal, written straight into this list; a
   * pairing finished elsewhere is the `gemies` event, which re-reads it (`useAppRealtime`).
   */
  const query = useQuery({
    queryKey: queryKeys.agents.external,
    enabled: canUsePrivateApi,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<ExternalAgentsList> => {
      const { data } = await apiClient.get<Partial<ExternalAgentsList>>(
        API_ROUTES.agents.external.list,
      );
      return {
        agents: data.agents ?? EMPTY,
        // A server without the field is a server without the relay.
        chatgptRelay: { enabled: data.chatgptRelay?.enabled === true },
        computers: data.computers ?? null,
      };
    },
  });
  const list = query.data ?? NO_LIST;
  const loading = isAuthenticated && query.isPending && !query.isError;
  // A `chatgpt` link is not a gemie: it never joins the list the gemie cards are drawn from.
  const agents = useMemo(() => list.agents.filter((link) => link.cli !== 'chatgpt'), [list.agents]);
  const chatgptLinks = useMemo(
    () => list.agents.filter((link) => link.cli === 'chatgpt'),
    [list.agents],
  );
  const chatgptRelayEnabled = list.chatgptRelay.enabled;

  /**
   * Mints a code: for a new agent, or to reconnect `agentId` (a new machine, a lost credential).
   * Throws when the server refuses (the caller shows the toast).
   */
  const createInvite = useCallback(
    async (agentId?: string) => {
      const response = await apiClient.post<Omit<PairingInvite, 'agentId'>>(
        API_ROUTES.agents.external.pair,
        agentId ? { locale, agentId } : { locale },
      );
      const created: PairingInvite = agentId ? { ...response.data, agentId } : response.data;
      setInvite(created);
      return created;
    },
    [locale],
  );

  const remove = useCallback(
    async (agentId: string) => {
      await apiClient.delete(API_ROUTES.agents.external.remove(agentId));
      const wasGemie = list.agents.some(
        (link) => link.agentId === agentId && link.cli !== 'chatgpt',
      );
      queryClient.setQueryData<ExternalAgentsList>(queryKeys.agents.external, (current) =>
        current
          ? {
              ...current,
              agents: current.agents.filter((agent) => agent.agentId !== agentId),
              computers:
                current.computers?.flatMap((computer) => {
                  const agentIds = computer.agentIds.filter((id) => id !== agentId);
                  return agentIds.length > 0 ? [{ ...computer, agentIds }] : [];
                }) ?? null,
            }
          : current,
      );
      // A reconnect code for it would reconnect nothing.
      setInvite((current) => (current?.agentId === agentId ? null : current));
      // The gemie leaves the sidebar's list too; a ChatGPT link was never in it.
      if (wasGemie) withStore(store, refreshMyAgents);
    },
    [queryClient, store, list.agents, setInvite],
  );

  /**
   * Mints a code for the ChatGPT relay (ADR 0047): `prompt` is the one-line command to run on the
   * computer. Throws when the server refuses, which includes the relay being off (404).
   */
  const createChatgptInvite = useCallback(async () => {
    const kind: PairingKind = 'chatgpt';
    const response = await apiClient.post<PairingInvite>(API_ROUTES.agents.external.pair, {
      locale,
      kind,
    });
    setChatgptInvite(response.data);
    return response.data;
  }, [locale, setChatgptInvite]);

  /**
   * Turns background use of the person's ChatGPT plan on or off. The switch moves at once and goes
   * back if the server refuses (the caller shows the toast).
   */
  const setChatgptConsent = useCallback(
    async (agentId: string, active: boolean) => {
      const write = (
        consent: (current: ChatgptConsent | null | undefined) => ChatgptConsent | null,
      ) =>
        queryClient.setQueryData<ExternalAgentsList>(queryKeys.agents.external, (current) =>
          current
            ? {
                ...current,
                agents: current.agents.map((link) =>
                  link.agentId === agentId ? { ...link, consent: consent(link.consent) } : link,
                ),
              }
            : current,
        );
      const before = queryClient
        .getQueryData<ExternalAgentsList>(queryKeys.agents.external)
        ?.agents.find((link) => link.agentId === agentId)?.consent;
      write((current) => ({
        version: current?.version ?? '',
        at: current?.at ?? new Date().toISOString(),
        active,
      }));
      try {
        const { data } = await apiClient.put<{ consent: ChatgptConsent }>(
          API_ROUTES.agents.external.consent(agentId),
          { active },
        );
        write(() => data.consent);
      } catch (error) {
        write(() => before ?? null);
        throw error;
      }
    },
    [queryClient],
  );

  /** Mints a code for a computer connected only to carry the browser (ADR 0053). */
  const createNetworkInvite = useCallback(async () => {
    const kind: PairingKind = 'network';
    const response = await apiClient.post<PairingInvite>(API_ROUTES.agents.external.pair, {
      locale,
      kind,
    });
    setNetworkInvite(response.data);
    return response.data;
  }, [locale, setNetworkInvite]);

  /**
   * Switches "route traffic through this computer" (ADR 0053). One computer at a time. The switch
   * moves at once and goes back if the server refuses (the caller shows the toast).
   */
  const setEgress = useCallback(
    async (computerId: string, active: boolean) => {
      const read = () =>
        queryClient.getQueryData<ExternalAgentsList>(queryKeys.agents.external)?.computers ?? null;
      const write = (computers: EgressComputer[] | null) =>
        queryClient.setQueryData<ExternalAgentsList>(queryKeys.agents.external, (current) =>
          current ? { ...current, computers } : current,
        );
      const before = read();
      write(
        before?.map((computer) => ({
          ...computer,
          egress:
            computer.computerId === computerId
              ? { active, at: active ? new Date().toISOString() : null }
              : active
                ? { active: false, at: null }
                : computer.egress,
        })) ?? null,
      );
      try {
        await apiClient.put(
          API_ROUTES.agents.external.egress(computerId),
          active ? { active, consentVersion: EGRESS_CONSENT_VERSION } : { active },
        );
      } catch (error) {
        write(before);
        throw error;
      }
    },
    [queryClient],
  );

  return {
    agents,
    computers: list.computers,
    networkInvite,
    networkInviteExpired,
    createNetworkInvite,
    setEgress,
    chatgptLinks,
    chatgptRelayEnabled,
    loading,
    invite,
    inviteExpired,
    chatgptInvite,
    chatgptInviteExpired,
    createInvite,
    createChatgptInvite,
    setChatgptConsent,
    remove,
  };
}
