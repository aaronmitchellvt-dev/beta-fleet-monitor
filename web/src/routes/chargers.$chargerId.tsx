import {
  Paper,
  Stack,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { chargerSessionsQuery } from '../api/queries';
import { TextLink } from '../components/links';
import { formatDateTime, formatDuration } from '../lib/format';
import { ScrollTable } from '../components/ScrollTable';

/** (3) One charger's session history, newest first (AP10: GSI1 CHARGER#<id>). */
export const Route = createFileRoute('/chargers/$chargerId')({
  loader: ({ context: { queryClient }, params: { chargerId } }) =>
    queryClient.ensureQueryData(chargerSessionsQuery(chargerId)),
  component: ChargerSessions,
});

function ChargerSessions() {
  const { chargerId } = Route.useParams();
  const { data: sessions } = useSuspenseQuery(chargerSessionsQuery(chargerId));
  const completed = sessions.filter((s) => s.energyKwh !== null);
  const totalKwh = completed.reduce((sum, s) => sum + (s.energyKwh ?? 0), 0);

  return (
    <Stack spacing={3}>
      <TextLink to="/chargers" underline="hover" color="text.secondary">
        ← Chargers
      </TextLink>
      <Stack spacing={0.5}>
        <Typography variant="h4" sx={{ fontWeight: 700 }}>
          {chargerId}
        </Typography>
        <Typography color="text.secondary">
          Last {sessions.length} sessions · {totalKwh.toFixed(0)} kWh delivered across {completed.length} completed
        </Typography>
      </Stack>

      <Paper variant="outlined">
        {sessions.length === 0 ? (
          <Typography color="text.secondary" sx={{ p: 2 }}>
            No sessions on this charger yet.
          </Typography>
        ) : (
          <ScrollTable>
            <TableHead>
              <TableRow>
                <TableCell>Aircraft</TableCell>
                <TableCell>Started</TableCell>
                <TableCell>Duration</TableCell>
                <TableCell align="right">Energy</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {sessions.map((s) => (
                <TableRow key={`${s.aircraftId}#${s.startedAt}`} hover>
                  <TableCell>
                    <TextLink to="/aircraft/$aircraftId" params={{ aircraftId: s.aircraftId }}>
                      {s.aircraftId}
                    </TextLink>
                  </TableCell>
                  <TableCell>{formatDateTime(s.startedAt)}</TableCell>
                  <TableCell>{s.endedAt ? formatDuration(s.startedAt, s.endedAt) : 'Charging…'}</TableCell>
                  <TableCell align="right">{s.energyKwh === null ? '–' : `${s.energyKwh.toFixed(1)} kWh`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </ScrollTable>
        )}
      </Paper>
    </Stack>
  );
}
