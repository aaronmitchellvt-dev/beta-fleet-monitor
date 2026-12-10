import type { AlertDto, Severity } from '@bfm/shared';
import {
  Alert,
  Button,
  Paper,
  Snackbar,
  Stack,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useResolveAlert } from '../api/mutations';
import { openAlertsQuery } from '../api/queries';
import { SEVERITIES, formatDateTime, timeAgo } from '../lib/format';
import { useNow } from '../lib/useNow';
import { SeverityChip } from './chips';
import { TextLink } from './links';
import { ScrollTable, wrapCell } from './ScrollTable';

const alertKey = (a: AlertDto) => `${a.aircraftId}#${a.raisedAt}#${a.alertType}`;

interface Props {
  severity: Severity | undefined;
  onSeverityChange: (severity: Severity | undefined) => void;
}

/**
 * (4) Open alerts, most severe first (the API's GSI1 sort order: AP11, or AP12 when
 * filtered), with a resolve action. Resolving is optimistic: see useResolveAlert.
 */
export function AlertsFeed({ severity, onSeverityChange }: Props) {
  const now = useNow();
  const { data: alerts } = useSuspenseQuery(openAlertsQuery(severity));
  const resolve = useResolveAlert();
  const [error, setError] = useState<string | null>(null);

  return (
    <Stack spacing={3}>
      <Stack spacing={0.5}>
        <Typography variant="h4" sx={{ fontWeight: 700 }}>
          Alerts
        </Typography>
        <Typography color="text.secondary">
          {alerts.length} open {severity ? severity.toLowerCase() : ''} alert{alerts.length === 1 ? '' : 's'} · most
          severe first
        </Typography>
      </Stack>

      <ToggleButtonGroup
        size="small"
        exclusive
        aria-label="Severity filter"
        value={severity ?? 'ALL'}
        onChange={(_e, value: Severity | 'ALL' | null) => {
          if (value) onSeverityChange(value === 'ALL' ? undefined : value);
        }}
      >
        <ToggleButton value="ALL">All</ToggleButton>
        {SEVERITIES.map((s) => (
          <ToggleButton key={s} value={s}>
            {s}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      <Paper variant="outlined">
        {alerts.length === 0 ? (
          <Typography color="text.secondary" sx={{ p: 2 }}>
            No open alerts. All clear.
          </Typography>
        ) : (
          <ScrollTable>
            <TableHead>
              <TableRow>
                <TableCell>Severity</TableCell>
                <TableCell>Aircraft</TableCell>
                <TableCell>Alert</TableCell>
                <TableCell>Raised</TableCell>
                <TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {alerts.map((a) => (
                <TableRow key={alertKey(a)} hover>
                  <TableCell>
                    <SeverityChip severity={a.severity} />
                  </TableCell>
                  <TableCell>
                    <TextLink to="/aircraft/$aircraftId" params={{ aircraftId: a.aircraftId }} sx={{ fontWeight: 600 }}>
                      {a.aircraftId}
                    </TextLink>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {a.baseId}
                    </Typography>
                  </TableCell>
                  <TableCell sx={wrapCell}>{a.message}</TableCell>
                  <TableCell>
                    {timeAgo(a.raisedAt, now)}
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {formatDateTime(a.raisedAt)}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Button
                      size="small"
                      variant="outlined"
                      aria-label={`Resolve ${a.alertType} on ${a.aircraftId}`}
                      onClick={() =>
                        resolve.mutate(a, { onError: (err) => setError(`Couldn't resolve the alert: ${err.message}`) })
                      }
                    >
                      Resolve
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </ScrollTable>
        )}
      </Paper>

      <Snackbar open={error !== null} autoHideDuration={6000} onClose={() => setError(null)}>
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      </Snackbar>
    </Stack>
  );
}
