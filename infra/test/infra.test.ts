import * as fs from 'node:fs';
import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { InfraStack } from '../lib/infra-stack';

// Synthesizing bundles the Lambda with esbuild, so build the template once.
let template: Template;
let app: cdk.App;
beforeAll(() => {
  app = new cdk.App();
  const stack = new InfraStack(app, 'TestStack', {
    env: { account: '123456789012', region: 'us-east-1' },
  });
  template = Template.fromStack(stack);
});

test('table has PK/SK, GSI1, on-demand billing, and TTL', () => {
  template.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
    KeySchema: [
      { AttributeName: 'PK', KeyType: 'HASH' },
      { AttributeName: 'SK', KeyType: 'RANGE' },
    ],
    BillingMode: 'PAY_PER_REQUEST',
    TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    GlobalSecondaryIndexes: [
      Match.objectLike({
        IndexName: 'GSI1',
        KeySchema: [
          { AttributeName: 'GSI1PK', KeyType: 'HASH' },
          { AttributeName: 'GSI1SK', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      }),
    ],
  });
});

test('every Lambda runs Node 22 on arm64', () => {
  template.resourceCountIs('AWS::Lambda::Function', 3);
  template.allResourcesProperties('AWS::Lambda::Function', {
    Runtime: 'nodejs22.x',
    Architectures: ['arm64'],
    Handler: 'index.handler',
  });
});

test('HTTP API has /health plus one route per access pattern', () => {
  template.resourceCountIs('AWS::ApiGatewayV2::Api', 1);
  template.resourceCountIs('AWS::ApiGatewayV2::Route', 10);
  for (const routeKey of [
    'GET /health',
    'GET /bases/{baseId}/aircraft',
    'GET /aircraft/{aircraftId}/telemetry',
    'GET /alerts',
    'POST /aircraft/{aircraftId}/alerts/resolve',
  ]) {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: routeKey });
  }
});

test('API allows the local dashboard origin and is throttled', () => {
  template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
    CorsConfiguration: Match.objectLike({ AllowOrigins: ['http://localhost:3000'] }),
  });
  template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
    StageName: '$default',
    DefaultRouteSettings: { ThrottlingRateLimit: 20, ThrottlingBurstLimit: 40 },
  });
});

test('API Lambda can read (table and GSI1) and update, nothing else', () => {
  template.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Action: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:UpdateItem'],
          Effect: 'Allow',
          Resource: Match.arrayWith([
            Match.objectLike({ 'Fn::Join': Match.arrayWith([Match.arrayWith(['/index/*'])]) }),
          ]),
        }),
      ]),
    },
  });
});

test('Lambda and simulator logs expire after one week', () => {
  template.resourceCountIs('AWS::Logs::LogGroup', 4);
  template.allResourcesProperties('AWS::Logs::LogGroup', {
    RetentionInDays: 7,
  });
});

test('telemetry queue redrives to a DLQ after 3 failed receives', () => {
  template.resourceCountIs('AWS::SQS::Queue', 2);
  template.hasResourceProperties('AWS::SQS::Queue', {
    VisibilityTimeout: 180,
    RedrivePolicy: { maxReceiveCount: 3, deadLetterTargetArn: Match.anyValue() },
  });
  template.hasResourceProperties('AWS::SQS::Queue', {
    MessageRetentionPeriod: 14 * 24 * 60 * 60,
  });
});

test('ingest Lambda consumes the queue with partial batch responses', () => {
  template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
    BatchSize: 10,
    FunctionResponseTypes: ['ReportBatchItemFailures'],
  });
});

test('ingest Lambda gets only the DynamoDB actions it uses', () => {
  template.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Action: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
          Effect: 'Allow',
        }),
      ]),
    },
  });
});

describe('simulator', () => {
  test('runs on Fargate Spot, arm64, with a public IP instead of a NAT gateway', () => {
    template.resourceCountIs('AWS::EC2::NatGateway', 0);
    template.resourceCountIs('AWS::EC2::VPCEndpoint', 0);
    template.hasResourceProperties('AWS::ECS::Service', {
      DesiredCount: 1,
      CapacityProviderStrategy: [{ CapacityProvider: 'FARGATE_SPOT', Weight: 1 }],
      NetworkConfiguration: { AwsvpcConfiguration: Match.objectLike({ AssignPublicIp: 'ENABLED' }) },
      DeploymentConfiguration: Match.objectLike({
        MinimumHealthyPercent: 0,
        MaximumPercent: 100,
        DeploymentCircuitBreaker: { Enable: true, Rollback: true },
      }),
    });
    template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      Cpu: '256',
      Memory: '512',
      RuntimePlatform: { CpuArchitecture: 'ARM64', OperatingSystemFamily: 'LINUX' },
    });
  });

  test('accepts no inbound traffic', () => {
    template.allResourcesProperties('AWS::EC2::SecurityGroup', {
      SecurityGroupIngress: Match.absent(),
    });
  });

  test('task role may send to the queue', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['sqs:SendMessage']),
            Effect: 'Allow',
          }),
        ]),
      },
    });
  });

  test('staged Docker build context has the Dockerfile and sources, not the whole repo', () => {
    // CDK copies the context into cdk.out, applying .dockerignore, and builds from that copy.
    const outdir = app.synth().directory;
    const assetDir = fs
      .readdirSync(outdir)
      .map((name) => path.join(outdir, name))
      .find((dir) => fs.existsSync(path.join(dir, 'simulator', 'src', 'main.ts')));
    expect(assetDir).toBeDefined();
    expect(fs.existsSync(path.join(assetDir!, 'simulator', 'Dockerfile'))).toBe(true);
    expect(fs.existsSync(path.join(assetDir!, 'shared', 'src', 'index.ts'))).toBe(true);
    expect(fs.existsSync(path.join(assetDir!, 'node_modules'))).toBe(false);
    expect(fs.existsSync(path.join(assetDir!, 'infra', 'lib'))).toBe(false);
  });

  test('can be paused with -c simulatorTasks=0', () => {
    const app = new cdk.App({ context: { simulatorTasks: 0 } });
    const stack = new InfraStack(app, 'PausedStack', {
      env: { account: '123456789012', region: 'us-east-1' },
    });
    Template.fromStack(stack).hasResourceProperties('AWS::ECS::Service', { DesiredCount: 0 });
  });
});
