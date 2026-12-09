import type { Severity } from '@bfm/shared';
import { type SearchSchemaInput, createFileRoute } from '@tanstack/react-router';
import { openAlertsQuery } from '../api/queries';
import { AlertsFeed } from '../components/AlertsFeed';
import { SEVERITIES } from '../lib/format';

interface AlertsSearch {
  severity?: Severity;
}

/** Untrusted ?severity= in; a known severity or nothing (all) out. */
function parseAlertsSearch(search: { severity?: unknown }): AlertsSearch {
  const value = search.severity;
  return typeof value === 'string' && (SEVERITIES as readonly string[]).includes(value)
    ? { severity: value as Severity }
    : {};
}

/** (4) Alerts feed. The severity filter lives in the URL (?severity=CRITICAL). */
export const Route = createFileRoute('/alerts')({
  validateSearch: (search: { severity?: unknown } & SearchSchemaInput) => parseAlertsSearch(search),
  loaderDeps: ({ search }) => ({ severity: search.severity }),
  loader: ({ context: { queryClient }, deps: { severity } }) =>
    queryClient.ensureQueryData(openAlertsQuery(severity)),
  component: AlertsPage,
});

function AlertsPage() {
  const { severity } = Route.useSearch();
  const navigate = Route.useNavigate();
  return <AlertsFeed severity={severity} onSeverityChange={(next) => navigate({ search: { severity: next } })} />;
}
