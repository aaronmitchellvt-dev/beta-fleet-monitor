import type { TelemetryPoint } from '@bfm/shared';
import {
  Alert,
  Box,
  Button,
  Grid,
  Paper,
  Skeleton,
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
import { createFileRoute, notFound, useRouter } from '@tanstack/react-router';
import { type ReactNode, Suspense, lazy } from 'react';
import { ApiError } from '../api/client';
import {
  aircraftAlertsQuery,
  aircraftQuery,
  aircraftSessionsQuery,
  telemetryQuery,
} from '../api/queries';
import { SeverityChip, SocBar, StatusChip } from '../components/chips';
import { TextLink } from '../components/links';
import { NotFound } from '../components/NotFound';
import {
  TEMP_CRITICAL_C,
  TEMP_WARNING_C,
  formatDateTime,
  formatDuration,
  tempColor,
  timeAgo,
} from '../lib/format';
import { RANGE_PRESETS, type RangePreset, resolveRange, validateRangeSearch } from '../lib/range';
import { useNow } from '../lib/useNow';
import { ScrollTable, wrapCell } from '../components/ScrollTable';

/** (2) Aircraft detail: latest state, telemetry charts over a URL-driven time range, history. */
export const Route = createFileRoute('/aircraft/$aircraftId')({
  // Untrusted ?range=... becomes a typed object (or the 1h default).
  validateSearch: validateRangeSearch,
  // Re-run the loader when the search params change (a new range).
  loaderDeps: ({ search }) => ({ search }),
  loader: async ({ context: { queryClient }, params: { aircraftId }, deps: { search } }) => {
    // Resolve "last 6h" to concrete timestamps once, here, and hand them to the
    // component, so loader and component use the same query key.
    const range = resolveRange(search, new Date());
    try {
      await Promise.all([
        queryClient.ensureQueryData(aircraftQuery(aircraftId)),
        queryClient.ensureQueryData(telemetryQuery(aircraftId, range.from, range.to)),
        queryClient.ensureQueryData(aircraftAlertsQuery(aircraftId)),
        queryClient.ensureQueryData(aircraftSessionsQuery(aircraftId)),
      ]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) throw notFound();
      throw err;
    }
    return range;
  },
  notFoundComponent: () => <NotFound message="No aircraft with that ID." />,
  component: AircraftDetail,
});

// The chart library is most of the bundle and only this page uses it, so it loads
// on demand: visiting the fleet overview never downloads it.
const TelemetryChart = lazy(() => import('../components/TelemetryChart'));

const soc = (p: TelemetryPoint) => p.soc;
const temp = (p: TelemetryPoint) => p.cellTempMaxC;

function AircraftDetail() {
  const { aircraftId } = Route.useParams();
  const search = Route.useSearch();
  const range = Route.useLoaderData();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const now = useNow();

  const { data: aircraft } = useSuspenseQuery(aircraftQuery(aircraftId));
  const { data: telemetry } = useSuspenseQuery(telemetryQuery(aircraftId, range.from, range.to));
  const { data: alerts } = useSuspenseQuery(aircraftAlertsQuery(aircraftId));
  const { data: sessions } = useSuspenseQuery(aircraftSessionsQuery(aircraftId));
  const latest = aircraft.latest;

  return (
    <Stack spacing={3}>
      <TextLink to="/" underline="hover" color="text.secondary">
        ← Fleet
      </TextLink>

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ justifyContent: 'space-between' }}>
        <Stack spacing={0.5}>
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
            <Typography variant="h4" sx={{ fontWeight: 700 }}>
              {aircraft.aircraftId}
            </Typography>
            {latest && <StatusChip status={latest.status} />}
          </Stack>
          <Typography color="text.secondary">
            {aircraft.baseId}
            {latest && ` · updated ${timeAgo(latest.updatedAt, now)}`}
          </Typography>
        </Stack>

        {latest && (
          <Paper variant="outlined" sx={{ p: 2, minWidth: { md: 420 } }}>
            <Stack spacing={1.5}>
              <SocBar soc={latest.soc} />
              <Stack direction="row" spacing={3}>
                <Metric label="Cell temp max" value={`${latest.cellTempMaxC.toFixed(1)} °C`} color={tempColor(latest.cellTempMaxC)} />
                <Metric label="Health" value={`${latest.soh.toFixed(0)} %`} color={latest.soh < 80 ? 'warning' : undefined} />
                <Metric label="Voltage" value={`${latest.packVoltageV.toFixed(0)} V`} />
                <Metric label="Current" value={`${latest.packCurrentA.toFixed(0)} A`} />
              </Stack>
            </Stack>
          </Paper>
        )}
      </Stack>

      <Stack direction="row" spacing={2} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={search.range}
          // Changing the range is a navigation: it updates ?range= in the URL, and the
          // loader fetches the new window.
          onChange={(_e, value: RangePreset | null) => value && navigate({ search: { range: value } })}
        >
          {(Object.keys(RANGE_PRESETS) as RangePreset[]).map((preset) => (
            <ToggleButton key={preset} value={preset}>
              Last {preset}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        {/* Presets are relative to "now": re-running the loader moves the window forward. */}
        <Button size="small" onClick={() => void router.invalidate()}>
          Refresh
        </Button>
        <Typography variant="body2" color="text.secondary">
          {formatDateTime(range.from)} – {formatDateTime(range.to)} · {telemetry.points.length} readings
        </Typography>
      </Stack>

      {telemetry.truncated && (
        <Alert severity="info">This range has more readings than the chart loads; showing the earliest ones.</Alert>
      )}

      <Suspense fallback={<Skeleton variant="rounded" height={300} />}>
        <Grid container spacing={2}>
          <Grid size={{ xs: 12, lg: 6 }}>
            <TelemetryChart title="State of charge" unit="%" points={telemetry.points} value={soc} color="#66bb6a" yMin={0} yMax={100} />
          </Grid>
          <Grid size={{ xs: 12, lg: 6 }}>
            <TelemetryChart
              title="Cell temperature (max)"
              unit="°C"
              points={telemetry.points}
              value={temp}
              color="#4fc3f7"
              yMin={10}
              yMax={75}
              thresholds={[
                { value: TEMP_WARNING_C, label: `Warning ${TEMP_WARNING_C} °C`, color: '#ffa726' },
                { value: TEMP_CRITICAL_C, label: `Critical ${TEMP_CRITICAL_C} °C`, color: '#f44336' },
              ]}
            />
          </Grid>
        </Grid>
      </Suspense>

      <Grid container spacing={2}>
        <Grid size={{ xs: 12, lg: 6 }}>
          <Section title="Recent alerts">
            {alerts.length === 0 ? (
              <Empty>No alerts.</Empty>
            ) : (
              <ScrollTable size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Severity</TableCell>
                    <TableCell>Alert</TableCell>
                    <TableCell>Raised</TableCell>
                    <TableCell>Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {alerts.map((a) => (
                    <TableRow key={`${a.raisedAt}#${a.alertType}`}>
                      <TableCell>
                        <SeverityChip severity={a.severity} />
                      </TableCell>
                      <TableCell sx={wrapCell}>{a.message}</TableCell>
                      <TableCell>{formatDateTime(a.raisedAt)}</TableCell>
                      <TableCell sx={{ color: a.status === 'OPEN' ? 'text.primary' : 'text.secondary' }}>
                        {a.status === 'OPEN' ? 'Open' : 'Resolved'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ScrollTable>
            )}
          </Section>
        </Grid>
        <Grid size={{ xs: 12, lg: 6 }}>
          <Section title="Charging sessions">
            {sessions.length === 0 ? (
              <Empty>No charging sessions.</Empty>
            ) : (
              <ScrollTable size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Charger</TableCell>
                    <TableCell>Started</TableCell>
                    <TableCell>Duration</TableCell>
                    <TableCell align="right">Energy</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sessions.map((s) => (
                    <TableRow key={s.startedAt}>
                      <TableCell>
                        <TextLink to="/chargers/$chargerId" params={{ chargerId: s.chargerId }}>
                          {s.chargerId}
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
          </Section>
        </Grid>
      </Grid>
    </Stack>
  );
}

function Metric({ label, value, color }: { label: string; value: string; color?: 'error' | 'warning' }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography sx={{ fontWeight: 600, color: color && `${color}.main` }}>{value}</Typography>
    </Box>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <Typography color="text.secondary">{children}</Typography>;
}
