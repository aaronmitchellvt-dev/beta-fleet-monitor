import {
  SEVERITY_KEY,
  aircraftBaseGsi1,
  aircraftMetaKey,
  alertKey,
  chargerBaseGsi1,
  chargerMetaKey,
  chargerSessionGsi1,
  normalizeTimestamp,
  openAlertGsi1,
  sessionKey,
  telemetryKey,
} from '../src/lib/keys';

describe('normalizeTimestamp', () => {
  test('normalizes to UTC with millisecond precision', () => {
    expect(normalizeTimestamp('2026-12-07T14:00:00Z')).toBe('2026-12-07T14:00:00.000Z');
    expect(normalizeTimestamp('2026-12-07T09:00:00-05:00')).toBe('2026-12-07T14:00:00.000Z');
  });

  test('rejects invalid input', () => {
    expect(() => normalizeTimestamp('not a date')).toThrow('Invalid timestamp');
  });

  test('normalized strings sort in time order', () => {
    const times = ['2026-12-07T14:00:10Z', '2026-12-07T09:00:00-05:00', '2026-12-07T13:59:59.5Z'];
    const sorted = times.map(normalizeTimestamp).sort();
    expect(sorted).toEqual([
      '2026-12-07T13:59:59.500Z',
      '2026-12-07T14:00:00.000Z',
      '2026-12-07T14:00:10.000Z',
    ]);
  });
});

describe('key builders match docs/access-patterns.md', () => {
  test('aircraft META and base membership', () => {
    expect(aircraftMetaKey('A-101')).toEqual({ PK: 'AIRCRAFT#A-101', SK: 'META' });
    expect(aircraftBaseGsi1('BTV', 'A-101')).toEqual({
      GSI1PK: 'BASE#BTV',
      GSI1SK: 'AIRCRAFT#A-101',
    });
  });

  test('telemetry', () => {
    expect(telemetryKey('A-101', '2026-12-07T14:00:00Z')).toEqual({
      PK: 'AIRCRAFT#A-101',
      SK: 'TELEMETRY#2026-12-07T14:00:00.000Z',
    });
  });

  test('alert and open-alert index entry', () => {
    expect(alertKey('A-101', '2026-12-07T14:00:00Z', 'OVERTEMP')).toEqual({
      PK: 'AIRCRAFT#A-101',
      SK: 'ALERT#2026-12-07T14:00:00.000Z#OVERTEMP',
    });
    expect(openAlertGsi1('WARNING', '2026-12-07T14:00:00Z', 'A-101')).toEqual({
      GSI1PK: 'ALERTS#OPEN',
      GSI1SK: '2-WARNING#2026-12-07T14:00:00.000Z#A-101',
    });
  });

  test('rejects ids that would break the # delimiter', () => {
    expect(() => aircraftMetaKey('A#101')).toThrow('Invalid aircraftId');
    expect(() => aircraftMetaKey('')).toThrow('Invalid aircraftId');
  });
});

describe('open alerts index ordering', () => {
  test('descending sort puts most severe first, newest first within a severity', () => {
    const entries = [
      openAlertGsi1('INFO', '2026-12-07T15:00:00Z', 'A-1'),
      openAlertGsi1('CRITICAL', '2026-12-07T10:00:00Z', 'A-2'),
      openAlertGsi1('WARNING', '2026-12-07T12:00:00Z', 'A-3'),
      openAlertGsi1('CRITICAL', '2026-12-07T11:00:00Z', 'A-4'),
    ].map((k) => k.GSI1SK);

    const descending = [...entries].sort().reverse();
    expect(descending.map((sk) => sk.split('#')[2])).toEqual(['A-4', 'A-2', 'A-3', 'A-1']);
  });

  test('severity keys are what AP12 filters on', () => {
    expect(SEVERITY_KEY).toEqual({ CRITICAL: '3-CRITICAL', WARNING: '2-WARNING', INFO: '1-INFO' });
  });
});

describe('charger and session keys', () => {
  test('charger META and base membership', () => {
    expect(chargerMetaKey('C-BTV-1')).toEqual({ PK: 'CHARGER#C-BTV-1', SK: 'META' });
    expect(chargerBaseGsi1('BASE-BTV', 'C-BTV-1')).toEqual({ GSI1PK: 'BASE#BASE-BTV', GSI1SK: 'CHARGER#C-BTV-1' });
  });

  test('a session lives under the aircraft and is indexed under the charger', () => {
    expect(sessionKey('A-101', '2026-12-07T14:00:00Z')).toEqual({
      PK: 'AIRCRAFT#A-101',
      SK: 'SESSION#2026-12-07T14:00:00.000Z',
    });
    expect(chargerSessionGsi1('C-BTV-1', '2026-12-07T14:00:00Z')).toEqual({
      GSI1PK: 'CHARGER#C-BTV-1',
      GSI1SK: 'SESSION#2026-12-07T14:00:00.000Z',
    });
  });

  test('rejects ids containing #', () => {
    expect(() => chargerMetaKey('C#1')).toThrow('Invalid chargerId');
  });
});
