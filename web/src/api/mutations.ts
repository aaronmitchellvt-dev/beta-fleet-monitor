/**
 * Resolve an alert with an optimistic update: the row disappears immediately, and
 * reappears only if the request fails. Every cached open-alerts list (all filters) is
 * updated, then refetched once the request settles so the cache matches the server.
 */
import type { AlertDto } from '@bfm/shared';
import { type QueryKey, useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from './client';

const OPEN_ALERTS_KEY = ['alerts', 'open'];

const sameAlert = (a: AlertDto, b: AlertDto) =>
  a.aircraftId === b.aircraftId && a.raisedAt === b.raisedAt && a.alertType === b.alertType;

export function useResolveAlert() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (alert: AlertDto) => {
      try {
        await api.resolveAlert(alert);
      } catch (err) {
        // 409: someone else resolved it first. The outcome we wanted already holds.
        if (err instanceof ApiError && err.status === 409) return;
        throw err;
      }
    },

    onMutate: async (alert) => {
      // Stop in-flight refetches from overwriting the optimistic state.
      await queryClient.cancelQueries({ queryKey: OPEN_ALERTS_KEY });
      const snapshots = queryClient.getQueriesData<AlertDto[]>({ queryKey: OPEN_ALERTS_KEY });
      queryClient.setQueriesData<AlertDto[]>({ queryKey: OPEN_ALERTS_KEY }, (old) =>
        old?.filter((a) => !sameAlert(a, alert)),
      );
      return { snapshots };
    },

    onError: (_err, _alert, context) => {
      // Roll back every list to what it was before the click.
      for (const [key, data] of context?.snapshots ?? []) {
        queryClient.setQueryData(key as QueryKey, data);
      }
    },

    onSettled: () => queryClient.invalidateQueries({ queryKey: ['alerts'] }),
  });
}
