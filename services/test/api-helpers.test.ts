import { decodeCursor, encodeCursor } from '../src/lib/api/cursor';
import { toAircraftSummary, toAlert, toTelemetryPoint } from '../src/lib/api/dto';
import { openAlertSeverityPrefix, telemetryRange } from '../src/lib/keys';

describe('cursor', () => {
  const key = { PK: 'AIRCRAFT#A-101', SK: 'TELEMETRY#2026-12-08T11:00:00.000Z' };

  test('round-trips a LastEvaluatedKey', () => {
    const cursor = encodeCursor(key);
    expect(cursor).not.toBeNull();
    expect(decodeCursor(cursor!, 'AIRCRAFT#A-101', 'TELEMETRY#')).toEqual(key);
  });

  test('no LastEvaluatedKey means no next page', () => {
    expect(encodeCursor(undefined)).toBeNull();
  });

  test.each([
    ['garbage', 'not-base64-json'],
    ['another partition', encodeCursor({ ...key, PK: 'AIRCRAFT#A-102' })!],
    ['another item type', encodeCursor({ ...key, SK: 'ALERT#x' })!],
    ['extra attributes', encodeCursor({ ...key, GSI1PK: 'x' })!],
  ])('rejects a cursor from %s', (_label, cursor) => {
    expect(() => decodeCursor(cursor, 'AIRCRAFT#A-101', 'TELEMETRY#')).toThrow('Invalid cursor');
  });
});

describe('dto mapping', () => {
  test('strips key attributes, ttl and internal fields', () => {
    const item = {
      PK: 'AIRCRAFT#A-101',
      SK: 'TELEMETRY#2026-12-08T11:00:00.000Z',
      type: 'TelemetryReading',
      ttl: 123,
      aircraftId: 'A-101',
      baseId: 'BASE-BTV',
      timestamp: '2026-12-08T11:00:00.000Z',
      soc: 50,
      soh: 95,
      cellTempMaxC: 30,
      packVoltageV: 760,
      packCurrentA: 100,
      status: 'CHARGING',
    };
    expect(toTelemetryPoint(item)).toEqual({
      timestamp: '2026-12-08T11:00:00.000Z',
      soc: 50,
      soh: 95,
      cellTempMaxC: 30,
      packVoltageV: 760,
      packCurrentA: 100,
      status: 'CHARGING',
    });
  });

  test('aircraft without readings has latest: null; alertLevels never leaks', () => {
    expect(toAircraftSummary({ aircraftId: 'A-1', baseId: 'B' })).toEqual({
      aircraftId: 'A-1',
      baseId: 'B',
      latest: null,
    });
    const withLatest = toAircraftSummary({
      aircraftId: 'A-1',
      baseId: 'B',
      latest: { updatedAt: 't', soc: 1, soh: 2, cellTempMaxC: 3, packVoltageV: 4, packCurrentA: 5, status: 'IDLE', alertLevels: {} },
    });
    expect(withLatest.latest).not.toHaveProperty('alertLevels');
  });

  test('open alert has resolvedAt: null', () => {
    expect(toAlert({ status: 'OPEN', GSI1PK: 'ALERTS#OPEN' })).toMatchObject({ resolvedAt: null });
    expect(toAlert({ status: 'OPEN', GSI1PK: 'ALERTS#OPEN' })).not.toHaveProperty('GSI1PK');
  });
});

describe('read key helpers', () => {
  test('telemetryRange gives inclusive, normalized SK bounds', () => {
    expect(telemetryRange('A-101', '2026-12-08T10:00:00Z', '2026-12-08T06:00:00-05:00')).toEqual({
      PK: 'AIRCRAFT#A-101',
      fromSK: 'TELEMETRY#2026-12-08T10:00:00.000Z',
      toSK: 'TELEMETRY#2026-12-08T11:00:00.000Z',
    });
  });

  test('severity prefix ends with # so 2-WARNING never matches 2-WARNINGX', () => {
    expect(openAlertSeverityPrefix('WARNING')).toBe('2-WARNING#');
  });
});
