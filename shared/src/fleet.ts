/**
 * Bases exist only as a key prefix in DynamoDB (no item of their own), so the
 * list lives here, shared by the simulator and the dashboard.
 */
export const BASES = [
  { baseId: 'BASE-BTV', name: 'Burlington, VT' },
  { baseId: 'BASE-PBG', name: 'Plattsburgh, NY' },
] as const;

export type BaseId = (typeof BASES)[number]['baseId'];
