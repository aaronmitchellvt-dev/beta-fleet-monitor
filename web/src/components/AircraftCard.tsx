import type { AircraftSummary } from '@bfm/shared';
import { Box, Card, CardActionArea, CardContent, Stack, Tooltip, Typography } from '@mui/material';
import { createLink } from '@tanstack/react-router';
import { isStale, tempColor, timeAgo } from '../lib/format';
import { SocBar, StatusChip } from './chips';

const CardLink = createLink(CardActionArea);

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body1" sx={{ fontWeight: 600, color }}>
        {value}
      </Typography>
    </Box>
  );
}

export function AircraftCard({ aircraft, now }: { aircraft: AircraftSummary; now: Date }) {
  const { latest } = aircraft;
  const stale = latest ? isStale(latest.updatedAt, now) : true;
  const temp = latest ? tempColor(latest.cellTempMaxC) : undefined;

  return (
    <Card variant="outlined" sx={{ opacity: stale ? 0.55 : 1, height: '100%' }}>
      <CardLink to="/aircraft/$aircraftId" params={{ aircraftId: aircraft.aircraftId }} sx={{ height: '100%' }}>
        <CardContent>
          <Stack spacing={2}>
            <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                {aircraft.aircraftId}
              </Typography>
              {latest && <StatusChip status={latest.status} />}
            </Stack>

            {latest ? (
              <>
                <SocBar soc={latest.soc} />
                <Stack direction="row" spacing={3}>
                  <Stat
                    label="Cell temp max"
                    value={`${latest.cellTempMaxC.toFixed(1)} °C`}
                    color={temp && `${temp}.main`}
                  />
                  <Stat label="Health" value={`${latest.soh.toFixed(0)} %`} color={latest.soh < 80 ? 'warning.main' : undefined} />
                  <Stat label="Pack" value={`${latest.packVoltageV.toFixed(0)} V`} />
                </Stack>
                <Tooltip title={new Date(latest.updatedAt).toLocaleString()}>
                  <Typography variant="caption" color={stale ? 'warning.main' : 'text.secondary'}>
                    {stale ? 'Stale: ' : ''}updated {timeAgo(latest.updatedAt, now)}
                  </Typography>
                </Tooltip>
              </>
            ) : (
              <Typography color="text.secondary">No readings yet.</Typography>
            )}
          </Stack>
        </CardContent>
      </CardLink>
    </Card>
  );
}
