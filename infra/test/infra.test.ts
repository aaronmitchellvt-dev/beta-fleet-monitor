import * as fs from 'node:fs';
import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { InfraStack } from '../lib/infra-stack';

// A tiny stand-in for web/dist/client, so tests don't need a web build.
const WEB_DIST = path.join(__dirname, 'fixtures', 'web-dist');

// Synthesizing bundles the Lambda with esbuild, so build the template once.
let template: Template;
let app: cdk.App;
beforeAll(() => {
  app = new cdk.App();
  const stack = new InfraStack(app, 'TestStack', {
    env: { account: '123456789012', region: 'us-east-1' },
    webDistPath: WEB_DIST,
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

test('every service Lambda runs Node 22 on arm64', () => {
  // Our functions all get TABLE_NAME; the others are CDK-managed helpers
  // (the BucketDeployment syncer and the bucket's auto-delete handler).
  const ours = template.findResources('AWS::Lambda::Function', {
    Properties: { Environment: { Variables: { TABLE_NAME: Match.anyValue() } } },
  });
  expect(Object.keys(ours)).toHaveLength(3);
  for (const fn of Object.values(ours)) {
    expect(fn.Properties).toMatchObject({
      Runtime: 'nodejs22.x',
      Architectures: ['arm64'],
      Handler: 'index.handler',
    });
  }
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

test('API allows the hosted and local dashboard origins and is throttled', () => {
  const [distributionId] = Object.keys(template.findResources('AWS::CloudFront::Distribution'));
  template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
    CorsConfiguration: Match.objectLike({
      AllowOrigins: [
        { 'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [distributionId, 'DomainName'] }]] },
        'http://localhost:3000',
      ],
    }),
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

test('Lambda, simulator and web deployment logs expire after one week', () => {
  template.resourceCountIs('AWS::Logs::LogGroup', 5);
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
      webDistPath: WEB_DIST,
    });
    Template.fromStack(stack).hasResourceProperties('AWS::ECS::Service', { DesiredCount: 0 });
  });
});

describe('dashboard hosting', () => {
  test('bucket is private and only CloudFront (via OAC) can read it', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Origins: [Match.objectLike({ OriginAccessControlId: Match.anyValue() })],
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
      }),
    });
  });

  test('client-side routes are rewritten to the SPA shell; files pass through', () => {
    const [fn] = Object.values(template.findResources('AWS::CloudFront::Function'));
    // The function is plain JS that CloudFront runs at the edge; run it here too.
    const handler = new Function(`${fn.Properties.FunctionCode}; return handler;`)() as (event: {
      request: { uri: string };
    }) => { uri: string };
    const rewrite = (uri: string) => handler({ request: { uri } }).uri;

    expect(rewrite('/')).toBe('/_shell.html');
    expect(rewrite('/aircraft/A-103')).toBe('/_shell.html');
    expect(rewrite('/chargers/C-BTV-1')).toBe('/_shell.html');
    expect(rewrite('/assets/main-abc123.js')).toBe('/assets/main-abc123.js');
    expect(rewrite('/favicon.ico')).toBe('/favicon.ico');
  });

  test('hashed assets are cached for a year, the shell never', () => {
    template.hasResourceProperties('Custom::CDKBucketDeployment', {
      DestinationBucketKeyPrefix: 'assets/',
      SystemMetadata: { 'cache-control': 'public, max-age=31536000, immutable' },
      Prune: false,
    });
    template.hasResourceProperties('Custom::CDKBucketDeployment', {
      SystemMetadata: { 'cache-control': 'no-cache' },
      DistributionPaths: ['/_shell.html'],
      Prune: false,
    });
  });

  test('fails with a clear message when the web build is missing', () => {
    const app = new cdk.App();
    expect(
      () =>
        new InfraStack(app, 'NoBuildStack', {
          env: { account: '123456789012', region: 'us-east-1' },
          webDistPath: path.join(__dirname, 'fixtures', 'does-not-exist'),
        }),
    ).toThrow(/npm run build -w web/);
  });
});
