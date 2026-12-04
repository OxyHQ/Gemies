import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useNotifications } from '../use-notifications';
import type { NotificationFilter } from '../../model/notification-feed';

const api = vi.hoisted(() => ({ get: vi.fn(), userId: 'A' }));
vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({ user: { id: api.userId }, canUsePrivateApi: true }),
}));
vi.mock('@/shared/api/client', () => ({ default: api }));
let tree: ReactTestRenderer;
let state: ReturnType<typeof useNotifications>;
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
});

describe('notification API adapter', () => {
  it('requests the server type and offset, shares its page cache within an account and isolates the next viewer', async () => {
    api.get.mockImplementation(
      async (_url: string, { params }: { params: { offset: number } }) => ({
        data: {
          notifications: [
            {
              id: api.userId + '-' + params.offset,
              type: 'agent_task_complete',
              title: 'Done',
              body: '',
              status: 'sent',
              priority: 'normal',
              createdAt: '2026-12-04T00:00:00Z',
            },
          ],
          total: 2,
          unreadCount: 2,
        },
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Reader({ filter }: { filter: NotificationFilter }) {
      state = useNotifications(1, filter);
      return null;
    }
    const app = () => (
      <QueryClientProvider client={client}>
        <Reader filter="agent_task_complete" />
      </QueryClientProvider>
    );
    await act(async () => {
      tree = create(app());
    });
    await vi.waitFor(() => expect(state.data?.notifications[0]?._id).toBe('A-0'));
    expect(api.get).toHaveBeenCalledWith('/notifications', {
      params: { limit: 1, offset: 0, type: 'agent_task_complete' },
      signal: expect.any(AbortSignal),
    });
    await act(async () => {
      await state.fetchNextPage();
    });
    await vi.waitFor(() =>
      expect(state.data?.notifications.map((item) => item._id)).toEqual(['A-0', 'A-1']),
    );
    expect(state.hasNextPage).toBe(false);
    api.userId = 'B';
    await act(async () => tree.update(app()));
    await vi.waitFor(() =>
      expect(state.data?.notifications.map((item) => item._id)).toEqual(['B-0']),
    );
    expect(api.get).toHaveBeenCalledTimes(3);
    client.clear();
  });
});
