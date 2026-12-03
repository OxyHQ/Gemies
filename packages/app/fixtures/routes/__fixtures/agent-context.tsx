import type { AgentMemory } from '@/features/agents/runtime/use-agent-memory';
import { AgentContextPanel } from '@/features/agents/ui/edit/agent-context';
import { AgentMemorySection } from '@/features/agents/ui/edit/sections/agent-memory-section';
import { AgentSkillsSection } from '@/features/agents/ui/edit/sections/agent-skills-section';
import {
  AliaSettingsContext,
  type AliaSettingsActions,
} from '@/features/settings/ui/settings-context';
import { queryKeys } from '@/shared/api/query-keys';
import type { Agent } from '@/shared/contracts/agents';
import { useTranslation } from '@/shared/i18n/use-translation';
import { toast } from '@oxy.so/bloom/toast';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

const AGENT_ID = 'demo-context-atlas';
const INSTRUCTIONS =
  'Ayuda a preparar la revisión semanal del producto. Resume primero lo urgente, incluye enlaces a las fuentes y pregunta si falta información para tomar una decisión.';
const SKILLS: Agent['skills'] = [
  {
    _id: 'demo-skill-research',
    name: 'research',
    displayName: 'Investigar y citar fuentes',
    icon: null,
    color: null,
  },
  {
    _id: 'demo-skill-review',
    name: 'weekly-review',
    displayName: 'Preparar revisiones semanales',
    icon: null,
    color: null,
  },
  {
    _id: 'demo-skill-writing',
    name: 'copy-editing',
    displayName: 'Revisar textos',
    icon: null,
    color: null,
  },
];
const MEMORIES = [
  'Las revisiones de producto son los jueves. En el resumen, las decisiones van antes de los detalles.',
  'La demo de diciembre se revisa primero en móvil y después en escritorio.',
];

function previewQueries(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false } },
  });
  const stamp = '2026-12-03T00:00:00Z';
  const memories: AgentMemory[] = MEMORIES.map((content, index) => ({
    id: 'preview-' + index,
    type: 'preference',
    content,
    importance: 2,
    source: 'user_stated',
    confidence: 1,
    sensitivity: null,
    validUntil: null,
    followUpAt: null,
    lastUsedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  }));
  client.setQueryData(queryKeys.agents.memory(AGENT_ID), memories);
  client.setQueryData(queryKeys.skills.installed, SKILLS);
  return client;
}

const previewSettings: AliaSettingsActions = {
  open: () => toast.info('La previsualización usa habilidades de muestra.'),
  close: () => undefined,
  afterClose: (action) => action(),
  params: {},
};

/** Fixture-only data. The production controller remains the only route to live Context. */
export default function AgentContextFixture() {
  const { t } = useTranslation();
  const router = useRouter();
  const { name } = useLocalSearchParams<{ name?: string }>();
  const agentName = name || 'Atlas';
  const [client] = useState(previewQueries);
  const [draft, setDraft] = useState({ systemPrompt: INSTRUCTIONS, skills: SKILLS.slice(0, 2) });

  return (
    <QueryClientProvider client={client}>
      <AliaSettingsContext.Provider value={previewSettings}>
        <View style={styles.frame}>
          <AgentContextPanel
            name={agentName}
            onClose={name && router.canGoBack() ? () => router.back() : undefined}
            draft={draft}
            edit={(patch) => setDraft((current) => ({ ...current, ...patch }))}
            memory={
              <AgentMemorySection
                agentId={AGENT_ID}
                name={agentName}
                title={t('agents.context.memory')}
                readOnly
              />
            }
            skills={
              <AgentSkillsSection
                isAlia={false}
                skills={draft.skills}
                onChange={(skills) => setDraft((current) => ({ ...current, skills }))}
              />
            }
          />
        </View>
      </AliaSettingsContext.Provider>
    </QueryClientProvider>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, alignSelf: 'center', width: '100%', maxWidth: 420 },
});
