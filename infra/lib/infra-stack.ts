import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib/core';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Construct } from 'constructs';

const REPO_ROOT = path.join(__dirname, '..', '..');

export class InfraStack extends cdk.Stack {
  public readonly table: dynamodb.TableV2;
  public readonly httpApi: apigwv2.HttpApi;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Single-table design: see docs/access-patterns.md.
    // Only key attributes are declared; DynamoDB is schemaless for everything else.
    this.table = new dynamodb.TableV2(this, 'FleetTable', {
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      globalSecondaryIndexes: [
        {
          indexName: 'GSI1',
          partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
          sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
          // projectionType defaults to ALL: index queries return full items.
        },
      ],
      // On-demand: pay per request, $0 when idle. No capacity planning.
      billing: dynamodb.Billing.onDemand(),
      // Items with an epoch-seconds `ttl` attribute are deleted automatically.
      timeToLiveAttribute: 'ttl',
      // Dev/portfolio project: delete the table with the stack instead of orphaning it.
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // Explicit log group so logs expire instead of being retained (and billed) forever.
    const healthLogGroup = new logs.LogGroup(this, 'HealthFnLogs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // NodejsFunction bundles the TypeScript entry with esbuild at synth time.
    const healthFn = new NodejsFunction(this, 'HealthFn', {
      entry: path.join(REPO_ROOT, 'services', 'src', 'handlers', 'health.ts'),
      handler: 'handler',
      // npm workspaces: one lockfile at the repo root. projectRoot defaults to its
      // directory, which contains both the entry file and esbuild.
      depsLockFilePath: path.join(REPO_ROOT, 'package-lock.json'),
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64, // Graviton: cheaper per GB-second
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      logGroup: healthLogGroup,
      environment: {
        TABLE_NAME: this.table.tableName,
      },
    });
    // No table grant yet: /health doesn't touch DynamoDB (least privilege).

    // HTTP API (API Gateway v2). The $default stage auto-deploys on every change.
    this.httpApi = new apigwv2.HttpApi(this, 'FleetApi');
    this.httpApi.addRoutes({
      path: '/health',
      methods: [apigwv2.HttpMethod.GET],
      // Lambda proxy integration; also adds the permission for API Gateway to invoke it.
      integration: new HttpLambdaIntegration('HealthIntegration', healthFn),
    });

    new cdk.CfnOutput(this, 'ApiUrl', { value: this.httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'TableName', { value: this.table.tableName });
  }
}
