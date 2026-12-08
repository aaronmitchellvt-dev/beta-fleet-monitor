import { alertLevels, alertsToRaise } from '../src/lib/alerts';

const normal = { cellTempMaxC: 30, soh: 95, soc: 60 };

describe('alertLevels', () => {
  test('a normal reading has no alert conditions', () => {
    expect(alertLevels(normal)).toEqual({});
  });

  test('threshold boundaries', () => {
    expect(alertLevels({ ...normal, cellTempMaxC: 54.9 })).toEqual({});
    expect(alertLevels({ ...normal, cellTempMaxC: 55 })).toEqual({ OVERTEMP: 'WARNING' });
    expect(alertLevels({ ...normal, cellTempMaxC: 65 })).toEqual({ OVERTEMP: 'CRITICAL' });
    expect(alertLevels({ ...normal, soh: 79 })).toEqual({ LOW_SOH: 'WARNING' });
    expect(alertLevels({ ...normal, soh: 69 })).toEqual({ LOW_SOH: 'CRITICAL' });
    expect(alertLevels({ ...normal, soc: 14 })).toEqual({ LOW_SOC: 'WARNING' });
  });

  test('several conditions at once', () => {
    expect(alertLevels({ cellTempMaxC: 70, soh: 75, soc: 10 })).toEqual({
      OVERTEMP: 'CRITICAL',
      LOW_SOH: 'WARNING',
      LOW_SOC: 'WARNING',
    });
  });
});

describe('alertsToRaise (edge-triggered)', () => {
  test('none -> WARNING raises', () => {
    expect(alertsToRaise({}, { ...normal, cellTempMaxC: 58 })).toEqual([
      { alertType: 'OVERTEMP', severity: 'WARNING', value: 58, message: 'Cell temperature 58 °C' },
    ]);
  });

  test('WARNING -> WARNING does not raise again', () => {
    expect(alertsToRaise({ OVERTEMP: 'WARNING' }, { ...normal, cellTempMaxC: 59 })).toEqual([]);
  });

  test('WARNING -> CRITICAL raises a new alert', () => {
    const raised = alertsToRaise({ OVERTEMP: 'WARNING' }, { ...normal, cellTempMaxC: 67 });
    expect(raised.map((a) => `${a.alertType}:${a.severity}`)).toEqual(['OVERTEMP:CRITICAL']);
  });

  test('CRITICAL -> WARNING (cooling down) does not raise', () => {
    expect(alertsToRaise({ OVERTEMP: 'CRITICAL' }, { ...normal, cellTempMaxC: 58 })).toEqual([]);
  });

  test('only the changed type raises when several are active', () => {
    const raised = alertsToRaise({ LOW_SOH: 'WARNING' }, { cellTempMaxC: 58, soh: 75, soc: 60 });
    expect(raised.map((a) => a.alertType)).toEqual(['OVERTEMP']);
  });
});
