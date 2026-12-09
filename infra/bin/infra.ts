#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { CiStack } from '../lib/ci-stack';
import { InfraStack } from '../lib/infra-stack';

const app = new cdk.App();
// Account comes from the current CLI credentials; region is pinned per CLAUDE.md.
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' };

const appStack = new InfraStack(app, 'BetaFleetMonitor', { env });

// Deployed once by hand; holds the role GitHub Actions uses to deploy the app stack.
new CiStack(app, 'BetaFleetMonitorCi', {
  env,
  githubRepo: 'aaronmitchellvt-dev/beta-fleet-monitor',
  // From https://api.github.com/repos/aaronmitchellvt-dev/beta-fleet-monitor (owner.id, id).
  githubOwnerId: 325790213,
  githubRepoId: 1485199457,
  deployBranch: 'main',
  appStackName: appStack.stackName,
});
