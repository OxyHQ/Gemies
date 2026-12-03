import type { InstalledSkill, Skill } from '@/features/skills/runtime/use-skills';
import { PreviewShelves } from '@/features/skills/ui/catalogue-shelf-preview';
import { SkillsCatalogue } from '@/features/skills/ui/skills-catalogue';
import apiClient from '@/shared/api/client';
import { queryKeys } from '@/shared/api/query-keys';
import { BloomWebViews } from '@/shell/bloom-web-views';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Text, View, Pressable } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

const skills: Skill[] = Array.from({ length: 96 }, (_, index) => ({
  _id: `fixture-skill-${index}`,
  name: `tool-${index}`,
  displayName: `Skill ${index}`,
  description: `Skill ${index}`,
  publisher: 'Oxy',
  source: index % 2 ? 'registry' : 'github',
  createdAt: '2026-01-01T14:00:00Z',
  updatedAt: '2026-08-01T14:00:00Z',
  allowedTools: [],
  tags: [],
  specMetadata: {},
  visibility: 'public',
  installCount: 3,
  icon: null,
  color: null,
  license: null,
  compatibility: null,
  sourceRepo: null,
  sourcePath: null,
  sourceUrl: null,
  ownerOxyUserId: null,
}));

export default function SkillsFixture() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, networkMode: 'always' },
          mutations: { networkMode: 'always' },
        },
      }),
  );
  const [ready, setReady] = useState(false);
  const [event, setEvent] = useState('');
  const { launcher, renderer } = useLocalSearchParams<{ launcher?: string; renderer?: string }>();
  const [open, setOpen] = useState(launcher !== '1');
  useEffect(() => {
    let installed: InstalledSkill[] = [];
    client.setQueryData(queryKeys.skills.installed, installed);
    client.setQueryData(queryKeys.skills.catalogue({ pageSize: '24' }), {
      pages: [skills.slice(0, 24)],
      pageParams: [0],
    });
    // Intercept only the catalogue fixtures. The production query, debounce, pagination,
    // mutation invalidation and accessibility targets are the ones exercised by this route.
    const intercept = apiClient.interceptors.request.use((request) => {
      if (
        request.url !== '/skills' &&
        !/^\/skills\/fixture-skill-\d+\/install$/.test(request.url ?? '')
      )
        return request;
      request.adapter = async (config) => {
        let data: unknown = {};
        if (config.url === '/skills') {
          const query = String(config.params?.query ?? '').toLowerCase();
          const offset = Number(config.params?.offset ?? 0);
          const limit = Number(config.params?.limit ?? 24);
          data = {
            skills: skills
              .filter((skill) => skill.displayName.toLowerCase().includes(query))
              .slice(offset, offset + limit),
          };
        } else {
          const skill = skills.find((item) => config.url === `/skills/${item._id}/install`);
          if (skill && !installed.some((item) => item._id === skill._id)) {
            installed = [
              ...installed,
              {
                ...skill,
                enabled: true,
                autoInvoke: true,
                pinnedVersion: null,
                installedVersion: 1,
              },
            ];
            client.setQueryData(queryKeys.skills.installed, installed);
            setEvent(`installed ${skill.name}`);
          }
        }
        return { status: 200, statusText: 'OK', config, headers: {}, data };
      };
      return request;
    });
    setReady(true);
    return () => {
      apiClient.interceptors.request.eject(intercept);
      client.clear();
    };
  }, [client]);
  return (
    <QueryClientProvider client={client}>
      <BloomWebViews>
        <View style={{ flex: 1 }}>
          {ready && !open && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open catalogue"
              onPress={() => setOpen(true)}
            >
              <Text>Open catalogue</Text>
            </Pressable>
          )}
          {ready && open && (
            <SkillsCatalogue
              ShelvesView={renderer === 'compiled' ? PreviewShelves : undefined}
              onOpenSkill={setEvent}
              onImport={() => setEvent('import')}
              onCreate={() => setEvent('create')}
            />
          )}
          {launcher === '1' && open && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close catalogue"
              onPress={() => {
                setOpen(false);
                setEvent('');
              }}
            >
              <Text>Close catalogue</Text>
            </Pressable>
          )}
          <Text>{event}</Text>
        </View>
      </BloomWebViews>
    </QueryClientProvider>
  );
}
