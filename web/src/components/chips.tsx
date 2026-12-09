import type { AircraftStatus, ChargerStatus, Severity } from '@bfm/shared';
import { Chip, LinearProgress, Stack, Typography } from '@mui/material';
import { CHARGER_STATUS_COLOR, SEVERITY_COLOR, STATUS_COLOR, STATUS_LABEL } from '../lib/format';

export function StatusChip({ status }: { status: AircraftStatus }) {
  return <Chip size="small" label={STATUS_LABEL[status]} color={STATUS_COLOR[status]} />;
}

export function ChargerStatusChip({ status }: { status: ChargerStatus }) {
  return (
    <Chip
      size="small"
      label={status === 'IN_USE' ? 'In use' : 'Available'}
      color={CHARGER_STATUS_COLOR[status]}
      variant={status === 'IN_USE' ? 'filled' : 'outlined'}
    />
  );
}

export function SeverityChip({ severity }: { severity: Severity }) {
  return <Chip size="small" label={severity} color={SEVERITY_COLOR[severity]} />;
}

/** State-of-charge bar: red below 15 % (the LOW_SOC threshold), amber below 30 %. */
export function SocBar({ soc }: { soc: number }) {
  const color = soc < 15 ? 'error' : soc < 30 ? 'warning' : 'success';
  return (
    <Stack spacing={0.5}>
      <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
        <Typography variant="caption" color="text.secondary">
          State of charge
        </Typography>
        <Typography variant="caption" sx={{ fontWeight: 600 }}>
          {soc.toFixed(1)} %
        </Typography>
      </Stack>
      <LinearProgress
        variant="determinate"
        value={soc}
        color={color}
        aria-label="State of charge"
        sx={{ height: 8, borderRadius: 4 }}
      />
    </Stack>
  );
}
