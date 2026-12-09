/**
 * TanStack Query options, one factory per API read. The same object is used by a
 * route's loader (queryClient.ensureQueryData: start fetching on navigation or link
 * hover) and by the component (useSuspenseQuery: read the cached data), so the key
 * and fetcher are defined once.
 *
 * Query keys are hierarchical, so related data can be invalidated together, e.g.
 * invalidating ['alerts'] refreshes every alerts list regardless of filter.
 */
import type { Severity } from '@bfm/shared';
import { queryOptions } from '@tanstack/react-query';
import { api } from './client';

/** Matches the simulator's 15 s tick: live views poll at the rate data changes. */
export const LIVE_REFETCH_MS = 15_000;

export const baseAircraftQuery = (baseId: string) =>
  queryOptions({
    queryKey: ['bases', baseId, 'aircraft'],
    queryFn: () => api.listAircraftAtBase(baseId),
    refetchInterval: LIVE_REFETCH_MS,
  });

export const baseChargersQuery = (baseId: string) =>
  queryOptions({
    queryKey: ['bases', baseId, 'chargers'],
    queryFn: () => api.listChargersAtBase(baseId),
    refetchInterval: LIVE_REFETCH_MS,
  });

export const aircraftQuery = (aircraftId: string) =>
  queryOptions({
    queryKey: ['aircraft', aircraftId],
    queryFn: () => api.getAircraft(aircraftId),
    refetchInterval: LIVE_REFETCH_MS,
  });

export const telemetryQuery = (aircraftId: string, from: string, to: string) =>
  queryOptions({
    queryKey: ['aircraft', aircraftId, 'telemetry', from, to],
    queryFn: () => api.getTelemetrySeries(aircraftId, from, to),
    // A fixed time range never changes once fetched; the page builds a new range
    // (new key) when the user picks a preset or refreshes.
    staleTime: Infinity,
  });

export const aircraftAlertsQuery = (aircraftId: string) =>
  queryOptions({
    queryKey: ['alerts', 'aircraft', aircraftId],
    queryFn: () => api.listAircraftAlerts(aircraftId),
    refetchInterval: LIVE_REFETCH_MS,
  });

export const aircraftSessionsQuery = (aircraftId: string) =>
  queryOptions({
    queryKey: ['aircraft', aircraftId, 'sessions'],
    queryFn: () => api.listAircraftSessions(aircraftId),
    refetchInterval: LIVE_REFETCH_MS,
  });

export const chargerSessionsQuery = (chargerId: string) =>
  queryOptions({
    queryKey: ['chargers', chargerId, 'sessions'],
    queryFn: () => api.listChargerSessions(chargerId),
    refetchInterval: LIVE_REFETCH_MS,
  });

export const openAlertsQuery = (severity?: Severity) =>
  queryOptions({
    queryKey: ['alerts', 'open', severity ?? 'ALL'],
    queryFn: () => api.listOpenAlerts(severity),
    refetchInterval: LIVE_REFETCH_MS,
  });
