import { expect, test } from 'vitest';
import { downsampleMinMax } from '../src/lib/downsample';

const id = (n: number) => n;

test('returns small inputs unchanged', () => {
  const points = [1, 2, 3];
  expect(downsampleMinMax(points, id, 10)).toBe(points);
});

test('caps the number of points', () => {
  const points = Array.from({ length: 5800 }, (_, i) => Math.sin(i / 50));
  expect(downsampleMinMax(points, id, 500).length).toBeLessThanOrEqual(500);
});

test('keeps a one-sample spike that averaging would hide', () => {
  const points = Array.from({ length: 5800 }, () => 30);
  points[2345] = 67;
  expect(Math.max(...downsampleMinMax(points, id, 500))).toBe(67);
});

test('keeps points in their original order', () => {
  const points = Array.from({ length: 1000 }, (_, i) => ({ t: i, v: (i * 7919) % 101 }));
  const result = downsampleMinMax(points, (p) => p.v, 100);
  for (let i = 1; i < result.length; i++) expect(result[i].t).toBeGreaterThan(result[i - 1].t);
});
