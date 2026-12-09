# Beta Fleet Monitor

Charging and battery-health monitor for a simulated fleet of electric aircraft.
A simulator streams telemetry through AWS into DynamoDB, and a dashboard shows the
fleet, telemetry charts, charging sessions and open alerts.

**Live dashboard:** https://d1obhypui8cpt9.cloudfront.net

## Architecture

```
simulator (ECS Fargate Spot)
   │  SendMessageBatch: telemetry readings + charging session events
   ▼
SQS TelemetryQueue ──(3 failed receives)──▶ DLQ
   │
   ▼
Ingestion Lambda ──▶ DynamoDB (single table + GSI1)
                          ▲
API Gateway (HTTP API) ──▶ API Lambda (9 read/resolve routes)
   ▲
   │  fetch, polled every 15 s (CORS)
Dashboard (TanStack Start SPA, web/)
   ▲
CloudFront (HTTPS, edge cache) ──▶ private S3 bucket (Origin Access Control)

GitHub Actions: PR → CI checks; merge to main → CI checks → cdk deploy (OIDC role)
```

- **Ingestion is idempotent and order-safe.** Each reading updates the aircraft's
  latest state in a conditional transaction, with an optimistic lock on `updatedAt`.
  Alerts are edge-triggered: one is raised only when severity increases.
- **One DynamoDB table, no scans.** Every view is a Query on the primary key or on
  one overloaded GSI. Open alerts live in a sparse index, sorted most severe first.
  Full design: [docs/access-patterns.md](docs/access-patterns.md).
- **Everything is defined in AWS CDK** ([infra/](infra/)): the app stack
  `BetaFleetMonitor`, plus `BetaFleetMonitorCi`, which holds the deploy role.

## Hosting and CI/CD

- **S3 + CloudFront.** The bucket is private. CloudFront reads it through Origin
  Access Control, so the CDN is the only way in. A CloudFront Function rewrites
  extensionless paths (`/aircraft/A-103`) to `/_shell.html`, so deep links load the
  app, while a missing real file still returns 403 instead of a misleading 200 page.
  Hashed assets are cached for a year (`immutable`); the shell is never cached, so a
  deploy is live on the next page load. See [infra/lib/web-hosting.ts](infra/lib/web-hosting.ts).
- **CI** ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on every PR, with no
  AWS access: `npm ci`, typecheck, tests, the web build and `cdk synth`.
- **CD** ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)) runs on merge to
  main: the same checks, then `cdk deploy`. AWS access is through **OIDC**: GitHub
  signs a short-lived token per run, and IAM exchanges it for about an hour of
  credentials for a role. Only this repo's main branch can use the role, and it can
  only assume the CDK bootstrap roles, so no AWS keys are stored in GitHub. See
  [infra/lib/ci-stack.ts](infra/lib/ci-stack.ts).

## Dashboard (web/)

TanStack Start in **SPA mode**: the build is static files plus one prerendered
`_shell.html`, so it can be hosted on S3 + CloudFront without a server. All data
comes from the REST API in the browser.

| View | Route | Data |
|---|---|---|
| Fleet overview | `/` | Aircraft per base (GSI1 `BASE#`) |
| Aircraft detail | `/aircraft/$id?range=1h\|6h\|24h` | Latest state, SoC and cell-temperature charts, alerts, sessions |
| Chargers | `/chargers`, `/chargers/$id` | Charger status per base, session history |
| Alerts | `/alerts?severity=CRITICAL` | Open alerts, most severe first, with Resolve |

How it fits together:
- **Router + Query.** Each route's `loader` calls `queryClient.ensureQueryData`, so
  data starts loading on navigation, or on link hover (`defaultPreload: 'intent'`).
  Components read it with `useSuspenseQuery`. The Router decides *when* to load;
  TanStack Query owns caching, deduplication and polling (`refetchInterval` 15 s).
- **State in the URL.** The date range and the severity filter are typed search
  params, checked by `validateSearch`, so views are shareable and the back button works.
- **Shared types, no zod in the browser.** API response types come from
  `@bfm/shared` with `import type`. Search params are checked with small TypeScript
  functions instead of zod.
- **Charts.** The client follows `nextCursor` across telemetry pages (up to 10 pages
  of 1,000 readings), then downsamples to about 500 points. It keeps each bucket's
  min and max, so temperature spikes aren't averaged away. The chart library is
  lazy-loaded, so only the aircraft page downloads it.
- **Resolve is optimistic.** The row disappears at once and comes back if the call
  fails. A 409 (already resolved) counts as success.

## Running it

Requires Node 22. From the repo root: `npm install`, `npm run typecheck`, `npm test`.

Dashboard against the deployed API:
```sh
cp web/.env.example web/.env.local   # set VITE_API_URL to the stack's ApiUrl output
cd web && npm run dev                # http://localhost:3000
```

Other commands: `cd web && npm run build | test | typecheck`. Infra and simulator
commands are in [CLAUDE.md](CLAUDE.md). The CDK app needs a web build
(`npm run build -w web`) before it will synthesize, because it uploads `web/dist/client`.

Two setup notes:
- `vite` is a root devDependency so npm hoists it next to the TanStack Start plugin,
  which imports it.
- `npm test` in web/ runs vitest through `scripts/vitest.mjs`. The launcher fixes a
  lowercase Windows drive letter (`c:\`), which otherwise makes every test file fail
  with "failed to find the current suite".

## Roadmap

- Authentication for the API (Cognito), since Resolve is a public write today.
- Separate dev and prod environments; a runtime `config.json` instead of baking
  `VITE_API_URL` into the build, so one build serves both.
- SNS notifications for CRITICAL alerts.
- Push updates (API Gateway WebSocket API) in place of polling.
