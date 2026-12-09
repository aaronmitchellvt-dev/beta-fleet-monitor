import { BASES } from '@bfm/shared/fleet';
import { Grid, Stack, Typography } from '@mui/material';
import { useSuspenseQueries } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { baseAircraftQuery } from '../api/queries';
import { AircraftCard } from '../components/AircraftCard';
import { useNow } from '../lib/useNow';

/** (1) Fleet overview: every base, every aircraft's latest state. One API call per base (AP7). */
export const Route = createFileRoute('/')({
  // Start both requests in parallel as soon as navigation (or link hover) begins.
  loader: ({ context: { queryClient } }) =>
    Promise.all(BASES.map((b) => queryClient.ensureQueryData(baseAircraftQuery(b.baseId)))),
  component: FleetOverview,
});

function FleetOverview() {
  const now = useNow();
  // Suspense queries: data is guaranteed (the loader fetched it); refetches every 15 s.
  const results = useSuspenseQueries({ queries: BASES.map((b) => baseAircraftQuery(b.baseId)) });
  const total = results.reduce((n, r) => n + r.data.length, 0);
  const charging = results.reduce((n, r) => n + r.data.filter((a) => a.latest?.status === 'CHARGING').length, 0);
  const flying = results.reduce((n, r) => n + r.data.filter((a) => a.latest?.status === 'IN_FLIGHT').length, 0);

  return (
    <Stack spacing={4}>
      <Stack spacing={0.5}>
        <Typography variant="h4" sx={{ fontWeight: 700 }}>
          Fleet overview
        </Typography>
        <Typography color="text.secondary">
          {total} aircraft · {flying} in flight · {charging} charging · live, updates every 15 s
        </Typography>
      </Stack>

      {BASES.map((base, i) => (
        <Stack key={base.baseId} spacing={2} component="section">
          <Typography variant="h6">
            {base.name}{' '}
            <Typography component="span" color="text.secondary">
              ({base.baseId})
            </Typography>
          </Typography>
          {results[i].data.length === 0 ? (
            <Typography color="text.secondary">No aircraft at this base.</Typography>
          ) : (
            <Grid container spacing={2}>
              {results[i].data.map((aircraft) => (
                <Grid key={aircraft.aircraftId} size={{ xs: 12, sm: 6, md: 4, lg: 3 }}>
                  <AircraftCard aircraft={aircraft} now={now} />
                </Grid>
              ))}
            </Grid>
          )}
        </Stack>
      ))}
    </Stack>
  );
}
