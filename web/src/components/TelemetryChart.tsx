import type { TelemetryPoint } from '@bfm/shared';
import { Paper, Stack, Typography } from '@mui/material';
import { ChartsReferenceLine } from '@mui/x-charts/ChartsReferenceLine';
import { LineChart } from '@mui/x-charts/LineChart';
import { useMemo } from 'react';
import { downsampleMinMax } from '../lib/downsample';

export interface Threshold {
  value: number;
  label: string;
  color: string;
}

interface Props {
  title: string;
  points: TelemetryPoint[];
  value: (p: TelemetryPoint) => number;
  unit: string;
  color: string;
  yMin?: number;
  yMax?: number;
  thresholds?: Threshold[];
}

/** Max points drawn; more would exceed the chart's pixel width anyway. */
const MAX_POINTS = 500;

export default function TelemetryChart({ title, points, value, unit, color, yMin, yMax, thresholds = [] }: Props) {
  // Downsample per metric: min/max bucketing keeps this metric's spikes visible.
  const sampled = useMemo(() => downsampleMinMax(points, value, MAX_POINTS), [points, value]);

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={1}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          {title}
        </Typography>
        {sampled.length === 0 ? (
          <Typography color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>
            No readings in this range.
          </Typography>
        ) : (
          <LineChart
            height={260}
            skipAnimation
            hideLegend
            xAxis={[
              {
                scaleType: 'time',
                data: sampled.map((p) => new Date(p.timestamp)),
                valueFormatter: (d: Date) =>
                  d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              },
            ]}
            yAxis={[{ min: yMin, max: yMax, valueFormatter: (v: number | null) => `${v ?? ''}` }]}
            series={[
              {
                data: sampled.map(value),
                label: title,
                color,
                showMark: false,
                valueFormatter: (v: number | null) => (v === null ? '' : `${v.toFixed(1)} ${unit}`),
              },
            ]}
          >
            {thresholds.map((t) => (
              <ChartsReferenceLine
                key={t.value}
                y={t.value}
                label={t.label}
                labelAlign="end"
                lineStyle={{ stroke: t.color, strokeDasharray: '6 4' }}
                labelStyle={{ fill: t.color, fontSize: 12 }}
              />
            ))}
          </LineChart>
        )}
      </Stack>
    </Paper>
  );
}
