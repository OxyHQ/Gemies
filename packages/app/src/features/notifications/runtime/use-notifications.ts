import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useOxy } from '@oxy.so/services/ui/client';
import { useMemo } from 'react';
import {
  mergeNotifications,
  notificationPage,
  type NotificationFilter,
} from '../model/notification-feed';
import apiClient from '@/shared/api/client';

export function useNotifications(limit = 30, filter: NotificationFilter = 'all') {
  const { user, canUsePrivateApi } = useOxy();
  const query = useInfiniteQuery({
    queryKey: ['notifications', user?.id, 'pages', filter, limit],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const response = await apiClient.get('/notifications', {
        params: { limit, offset: pageParam, ...(filter === 'all' ? {} : { type: filter }) },
        signal,
      });
      return notificationPage(response.data, pageParam);
    },
    getNextPageParam: (last) => last.nextOffset,
    // The account's realtime notification event invalidates this prefix.
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    retry: 2,
    enabled: canUsePrivateApi && !!user?.id,
  });
  const data = useMemo(
    () =>
      query.data && {
        notifications: mergeNotifications(query.data.pages),
        unreadCount: query.data.pages[0]?.unreadCount ?? 0,
      },
    [query.data],
  );
  return { ...query, data };
}

export function useUnreadCount() {
  const { user, canUsePrivateApi } = useOxy();

  return useQuery<{ count: number }>({
    queryKey: ['notifications', user?.id, 'unread-count'],
    queryFn: async () => {
      const res = await apiClient.get('/notifications/unread-count');
      return res.data;
    },
    staleTime: Number.POSITIVE_INFINITY, // the `notification` event re-reads it
    refetchInterval: false, // rely on socket-driven invalidation
    retry: 1,
    enabled: canUsePrivateApi && !!user?.id,
  });
}

export function useMarkAsRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (notificationId: string) => {
      const res = await apiClient.patch(`/notifications/${notificationId}/read`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useMarkAllAsRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      const res = await apiClient.post('/notifications/read-all');
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useDismissNotification() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (notificationId: string) => {
      const res = await apiClient.patch(`/notifications/${notificationId}/dismiss`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}
