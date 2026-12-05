# Beta Fleet Monitor

Electric aircraft charging and battery health monitor. Simulated fleet telemetry
flows through AWS to a dashboard.

## Architecture
- infra/: AWS CDK (TypeScript). All AWS resources are defined here, never in console.
- services/: Lambda handlers (API + SQS ingestion), TypeScript.
- simulator/: Containerized telemetry generator, runs on ECS Fargate.
- web/: TanStack Start app (TanStack Router + Query), TypeScript.
- shared/: Types shared across packages.
- Data: single DynamoDB table (PK/SK + GSI1). See docs/access-patterns.md.

## Commands
- Infra: `cd infra && npx cdk synth | diff | deploy`
- Web: `cd web && npm run dev | test | lint`
- Typecheck everything before committing.

## Conventions
- TypeScript strict mode; no `any` without a comment explaining why.
- Lambda handlers stay thin: parse input, call a function in a separate module, return.
- DynamoDB key construction lives in one module (services/lib/keys.ts); never build keys inline.
- Region is us-east-1. Node 22.
- Small commits, branch per feature, conventional commit messages.

## Rules
- Never commit secrets or .env files. Never run `cdk deploy` or `cdk destroy` unless asked.
- Never create NAT Gateways or any always-on paid resource without asking.
- Ask before adding dependencies.
- Explain AWS concepts briefly when introducing them. I'm learning this stack.