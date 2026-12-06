export interface HealthStatus {
  status: 'ok';
  service: string;
  time: string;
}

export function getHealth(now: Date = new Date()): HealthStatus {
  return {
    status: 'ok',
    service: 'beta-fleet-monitor',
    time: now.toISOString(),
  };
}
