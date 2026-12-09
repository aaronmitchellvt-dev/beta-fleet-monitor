# Beta Fleet Monitor

Electric aircraft charging and battery health monitor. Simulated fleet telemetry
flows through AWS to a dashboard.

## Project goals and context
This is a portfolio project I'm building in about 5 days to prepare for interviews
at Beta Technologies (electric aircraft), applying for a full-stack role. The job
asks for: React/TypeScript, TanStack Start or Next.js, AWS Lambda and Fargate, AWS CDK,
REST APIs, SQL/NoSQL databases, Git and CI/CD, and agentic coding tools.

About me: 4 years of experience (3 at Daimler Truck). Strong in Next.js/MUI/TypeScript
and Python/Flask/SQLAlchemy/MSSQL/Celery/Redis/Docker. Used Jenkins before. New to AWS
(Lambda, Fargate, CDK, DynamoDB), so this project is how I'm learning them.

How to work with me:
- The goal is understanding, not just working code. I need to explain every design choice
  in an interview. Use plan mode for anything non-trivial and explain tradeoffs.
- When introducing an AWS or DynamoDB concept, explain it briefly and compare it to
  SQL/Flask equivalents where useful.
- Keep scope small. A working, well-explained slice beats a sprawling half-finished app.
- Prefer small commits on feature branches with PRs, so git history is clean.

## Product concept
A simulator emulates a small fleet of electric aircraft and chargers, emitting battery
state of charge, cell temperatures, voltage, and charging session events. Backend
ingests the readings, stores them in DynamoDB, and flags anomalies (e.g. cell temp over
threshold). A web dashboard shows the fleet.

Flow: simulator (Fargate) -> SQS -> ingestion Lambda -> DynamoDB (+ SNS for alerts)
REST API: API Gateway + Lambda. Frontend: TanStack Start + TanStack Query/Router.

UI views: (1) fleet overview, (2) aircraft detail with battery/temp charts and date range,
(3) chargers and sessions, (4) alerts feed with severity filter and resolve action.

## DynamoDB design
Source of truth: docs/access-patterns.md (full key tables, all access patterns, trade-offs).
Single table, on-demand billing, TTL (`ttl`) on telemetry, one overloaded GSI (GSI1PK/GSI1SK).
Key summary:
- Aircraft: PK=AIRCRAFT#id, SK=META (holds latest state); GSI1PK=BASE#baseId, GSI1SK=AIRCRAFT#id
- Charger: PK=CHARGER#id, SK=META; GSI1PK=BASE#baseId, GSI1SK=CHARGER#id
- Telemetry: PK=AIRCRAFT#id, SK=TELEMETRY#isoTs (7-day TTL)
- Charging session: PK=AIRCRAFT#id, SK=SESSION#isoStart; GSI1PK=CHARGER#id, GSI1SK=SESSION#isoStart
- Alert: PK=AIRCRAFT#id, SK=ALERT#isoTs#alertType; status OPEN|RESOLVED; severity CRITICAL|WARNING|INFO.
  While open: GSI1PK=ALERTS#OPEN, GSI1SK=severityKey#isoTs#aircraftId, where severityKey is
  3-CRITICAL | 2-WARNING | 1-INFO (rank makes descending order = most severe first).
  Sparse index: resolving removes the GSI1 keys.
Main patterns: fleet overview per base (GSI1 BASE#), aircraft detail (Query PK=AIRCRAFT#id),
telemetry range (SK BETWEEN TELEMETRY#from AND TELEMETRY#to), charger sessions (GSI1 CHARGER#),
open alerts most severe first (GSI1 ALERTS#OPEN, descending), severity filter
(begins_with severityKey#). No scans.
Ingestion (W1) is idempotent and order-safe: conditional transaction with an optimistic lock on
latest.updatedAt; alerts are edge-triggered (raised only when severity increases).

## Status
Done: AWS account, IAM, budget alert, CLI, CDK bootstrap (us-east-1), repo on GitHub.
Done: docs/access-patterns.md. CDK stack `BetaFleetMonitor` (DynamoDB table + GSI1, health
Lambda, HTTP API GET /health): deployed to us-east-1, GET /health returns 200. Repo is npm
workspaces (root package.json: infra, services, shared, simulator; run `npm install` from the root).
Day 2 (branch feat/ingestion): shared/ zod telemetry schema, services/src/lib/keys.ts, ingestion
Lambda fed by TelemetryQueue (+ DLQ). Deployed and verified end-to-end with the AWS CLI (normal
reading, edge-triggered WARNING then CRITICAL, stale reading ignored, malformed message to DLQ).
Day 3 (branch feat/simulator-and-read-api): charging session events (W2) and charger status;
read API (one ApiFn Lambda, 9 routes, CORS for localhost:3000, throttled); simulator workspace
running as an always-on Fargate Spot service (~$13/month; pause with -c simulatorTasks=0).
All deployed and verified.
Day 4 (branch feat/dashboard): TanStack Start dashboard in web/, SPA mode, MUI + MUI X Charts,
all four views running locally against the deployed API (loaders + TanStack Query, 15 s polling,
typed search params, optimistic resolve, lazy-loaded charts). Not hosted yet.
Day 5 (branch feat/hosting-and-ci): dashboard hosted on S3 + CloudFront (WebUrl output:
https://d1obhypui8cpt9.cloudfront.net); GitHub Actions CI on PRs and deploy on merge to main via an OIDC role
(stack BetaFleetMonitorCi, deployed by hand once). Repo variables: AWS_DEPLOY_ROLE_ARN, optional
SIMULATOR_TASKS. SNS alert notifications deferred; API has no auth.


## Architecture
- infra/: AWS CDK (TypeScript). All AWS resources are defined here, never in console.
- services/: Lambda handlers (API + SQS ingestion), TypeScript.
- simulator/: Containerized telemetry generator, runs on ECS Fargate.
- web/: TanStack Start app (TanStack Router + Query), TypeScript. Hosted on S3 + CloudFront.
- .github/workflows/: ci.yml (PR checks), deploy.yml (merge to main -> cdk deploy via OIDC).
- shared/: Types and zod schemas shared across packages (@bfm/shared; imported as TS source).
- Data: single DynamoDB table (PK/SK + GSI1). See docs/access-patterns.md.

## Commands
- All packages (from repo root): `npm install`, `npm run typecheck`, `npm test`
- Infra: `cd infra && npx cdk synth | diff | deploy`. Two stacks: BetaFleetMonitor (the app) and
  BetaFleetMonitorCi (the GitHub OIDC deploy role). Synth needs a web build first (`npm run build -w web`);
  deploy needs Docker Desktop running (CDK builds the simulator image). Merges to main deploy the
  app stack through GitHub Actions. Pause the simulator: `npx cdk deploy -c simulatorTasks=0` (a later
  deploy without the flag starts it again; for CI deploys set the repo variable SIMULATOR_TASKS=0).
- Simulator locally: `QUEUE_URL=<TelemetryQueueUrl output> npm run simulate -w simulator`
  (Ctrl-C ends open sessions cleanly).
- Web: `cd web && npm run dev | build | test | typecheck`. Needs web/.env.local (copy
  web/.env.example, set VITE_API_URL to the ApiUrl output). Dev server is localhost:3000 (the API's
  CORS origin). `npm test` goes through scripts/vitest.mjs (fixes lowercase Windows drive letters).
- Typecheck everything before committing.

## Conventions
- TypeScript strict mode; no `any` without a comment explaining why.
- Lambda handlers stay thin: parse input, call a function in a separate module, return.
- DynamoDB key construction lives in one module (services/src/lib/keys.ts); never build keys inline.
- Region is us-east-1. Node 22.
- Small commits, branch per feature, conventional commit messages.

## Rules
- Never commit secrets or .env files. Never run `cdk deploy` or `cdk destroy` unless asked.
- Never create NAT Gateways or any always-on paid resource without asking.
- Ask before adding dependencies.
- Explain AWS concepts briefly when introducing them. I'm learning this stack.