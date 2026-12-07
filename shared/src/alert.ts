import { z } from 'zod';

export const Severity = z.enum(['INFO', 'WARNING', 'CRITICAL']);
export type Severity = z.infer<typeof Severity>;

export const AlertType = z.enum(['OVERTEMP', 'LOW_SOH', 'LOW_SOC']);
export type AlertType = z.infer<typeof AlertType>;

export const AlertStatus = z.enum(['OPEN', 'RESOLVED']);
export type AlertStatus = z.infer<typeof AlertStatus>;
