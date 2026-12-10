import { BASES } from '@bfm/shared/fleet';
import {
  Paper,
  Stack,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useSuspenseQueries } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { baseChargersQuery } from '../api/queries';
import { ChargerStatusChip } from '../components/chips';
import { TextLink } from '../components/links';
import { timeAgo } from '../lib/format';
import { useNow } from '../lib/useNow';
import { ScrollTable } from '../components/ScrollTable';

/** (3) Chargers at every base with their live status (AP8). */
export const Route = createFileRoute('/chargers/')({
  loader: ({ context: { queryClient } }) =>
    Promise.all(BASES.map((b) => queryClient.ensureQueryData(baseChargersQuery(b.baseId)))),
  component: Chargers,
});

function Chargers() {
  const now = useNow();
  const results = useSuspenseQueries({ queries: BASES.map((b) => baseChargersQuery(b.baseId)) });
  const all = results.flatMap((r) => r.data);
  const inUse = all.filter((c) => c.status === 'IN_USE').length;

  return (
    <Stack spacing={4}>
      <Stack spacing={0.5}>
        <Typography variant="h4" sx={{ fontWeight: 700 }}>
          Chargers
        </Typography>
        <Typography color="text.secondary">
          {all.length} chargers · {inUse} in use
        </Typography>
      </Stack>

      {BASES.map((base, i) => (
        <Stack key={base.baseId} spacing={2} component="section">
          <Typography variant="h6">{base.name}</Typography>
          <Paper variant="outlined">
            {results[i].data.length === 0 ? (
              <Typography color="text.secondary" sx={{ p: 2 }}>
                No chargers have reported at this base yet.
              </Typography>
            ) : (
              <ScrollTable>
                <TableHead>
                  <TableRow>
                    <TableCell>Charger</TableCell>
                    <TableCell>Power</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Charging</TableCell>
                    <TableCell>Last event</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {results[i].data.map((c) => (
                    <TableRow key={c.chargerId} hover>
                      <TableCell>
                        <TextLink to="/chargers/$chargerId" params={{ chargerId: c.chargerId }} sx={{ fontWeight: 600 }}>
                          {c.chargerId}
                        </TextLink>
                      </TableCell>
                      <TableCell>{c.powerKw} kW</TableCell>
                      <TableCell>
                        <ChargerStatusChip status={c.status} />
                      </TableCell>
                      <TableCell>
                        {c.currentAircraftId ? (
                          <TextLink to="/aircraft/$aircraftId" params={{ aircraftId: c.currentAircraftId }}>
                            {c.currentAircraftId}
                          </TextLink>
                        ) : (
                          '–'
                        )}
                      </TableCell>
                      <TableCell>{timeAgo(c.lastEventAt, now)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ScrollTable>
            )}
          </Paper>
        </Stack>
      ))}
    </Stack>
  );
}
