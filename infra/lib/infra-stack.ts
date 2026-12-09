import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib/core';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Construct } from 'constructs';
import { Simulator } from './simulator';
import { WebHosting } from './web-hosting';

const REPO_ROOT = path.join(__dirname, '..', '..');

export interface InfraStackProps extends cdk.StackProps {
  /** The dashboard build to host. Defaults to web/dist/client; tests pass a fixture. */
  readonly webDistPath?: string;
}

export class InfraStack extends cdk.Stack {
  public readonly table: dynamodb.TableV2;
  public readonly httpApi: apigwv2.HttpApi;
  public readonly telemetryQueue: sqs.Queue;

  constructor(scope: Construct, id: string, props?: InfraStackProps) {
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

    // ---------- Dashboard: S3 + CloudFront ----------

    const web = new WebHosting(this, 'Web', {
      distPath: props?.webDistPath ?? path.join(REPO_ROOT, 'web', 'dist', 'client'),
    });

    // ---------- Read side: HTTP API ----------

    const healthFn = this.serviceFunction('HealthFn', 'health.ts', {
      timeout: cdk.Duration.seconds(10),
    });
    // No table grant: /health doesn't touch DynamoDB (least privilege).

    // HTTP API (API Gateway v2). The $default stage auto-deploys on every change.
    this.httpApi = new apigwv2.HttpApi(this, 'FleetApi', {
      // CORS: API Gateway answers browser preflight (OPTIONS) requests itself and adds
      // the CORS headers to Lambda responses. Allowed: the hosted dashboard and the
      // local dev server (localhost:3000).
      corsPreflight: {
        allowOrigins: [web.origin, 'http://localhost:3000'],
        allowMethods: [apigwv2.CorsHttpMethod.GET, apigwv2.CorsHttpMethod.POST],
        allowHeaders: ['content-type'],
        maxAge: cdk.Duration.days(1),
      },
    });

    // Throttle every route on the $default stage. The API has no auth yet and one
    // route writes, so this caps what a misbehaving client can cost.
    // HttpApi has no prop for this, so set it on the underlying CloudFormation
    // resource (a CDK "escape hatch").
    const defaultStage = this.httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage;
    defaultStage.defaultRouteSettings = { throttlingRateLimit: 20, throttlingBurstLimit: 40 };

    this.httpApi.addRoutes({
      path: '/health',
      methods: [apigwv2.HttpMethod.GET],
      // Lambda proxy integration; also adds the permission for API Gateway to invoke it.
      integration: new HttpLambdaIntegration('HealthIntegration', healthFn),
    });

    // One Lambda serves every data route; it dispatches on event.routeKey
    // (services/src/lib/api/routes.ts). Keep this list in sync with that table.
    const apiFn = this.serviceFunction('ApiFn', 'api.ts', {
      timeout: cdk.Duration.seconds(10),
    });
    // Reads (GetItem, Query on the table and GSI1) plus UpdateItem for resolving alerts.
    this.table.grant(apiFn, 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:UpdateItem');

    const apiIntegration = new HttpLambdaIntegration('ApiIntegration', apiFn);
    const apiRoutes: [apigwv2.HttpMethod, string][] = [
      [apigwv2.HttpMethod.GET, '/bases/{baseId}/aircraft'],
      [apigwv2.HttpMethod.GET, '/bases/{baseId}/chargers'],
      [apigwv2.HttpMethod.GET, '/aircraft/{aircraftId}'],
      [apigwv2.HttpMethod.GET, '/aircraft/{aircraftId}/telemetry'],
      [apigwv2.HttpMethod.GET, '/aircraft/{aircraftId}/sessions'],
      [apigwv2.HttpMethod.GET, '/aircraft/{aircraftId}/alerts'],
      [apigwv2.HttpMethod.GET, '/chargers/{chargerId}/sessions'],
      [apigwv2.HttpMethod.GET, '/alerts'],
      [apigwv2.HttpMethod.POST, '/aircraft/{aircraftId}/alerts/resolve'],
    ];
    for (const [method, routePath] of apiRoutes) {
      this.httpApi.addRoutes({ path: routePath, methods: [method], integration: apiIntegration });
    }

    // ---------- Write side: telemetry ingestion ----------

    // Messages that fail processing 3 times land here for inspection instead of
    // retrying forever.
    const telemetryDlq = new sqs.Queue(this, 'TelemetryDLQ', {
      retentionPeriod: cdk.Duration.days(14),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });

    const ingestTimeout = cdk.Duration.seconds(30);

    this.telemetryQueue = new sqs.Queue(this, 'TelemetryQueue', {
      // While a batch is being processed its messages are hidden from other consumers.
      // AWS recommends >= 6x the consumer Lambda timeout.
      visibilityTimeout: cdk.Duration.seconds(ingestTimeout.toSeconds() * 6),
      deadLetterQueue: { queue: telemetryDlq, maxReceiveCount: 3 },
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });

    const ingestFn = this.serviceFunction('IngestFn', 'ingest.ts', {
      timeout: ingestTimeout,
    });
    // Least privilege: exactly what services/src/lib/db.ts calls. A TransactWriteItems
    // call is authorized by the item-level actions inside it (Update, Put).
    this.table.grant(ingestFn, 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem');

    // Event source mapping: AWS polls the queue and invokes the function with batches,
    // then deletes the messages that succeeded. reportBatchItemFailures lets the handler
    // return only the failed message IDs so the rest of the batch isn't retried.
    ingestFn.addEventSource(
      new SqsEventSource(this.telemetryQueue, {
        batchSize: 10,
        reportBatchItemFailures: true,
      }),
    );

    // ---------- Simulator: Fargate Spot service publishing to the queue ----------

    // Pause with `cdk deploy -c simulatorTasks=0` (no running task, ~$0).
    const simulatorTasks = Number(this.node.tryGetContext('simulatorTasks') ?? 1);
    const simulator = new Simulator(this, 'Simulator', {
      queue: this.telemetryQueue,
      desiredCount: simulatorTasks,
      tickSeconds: 15,
    });

    new cdk.CfnOutput(this, 'ApiUrl', { value: this.httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'WebUrl', { value: web.origin });
    new cdk.CfnOutput(this, 'WebBucket', { value: web.bucket.bucketName });
    new cdk.CfnOutput(this, 'SimulatorCluster', { value: simulator.service.cluster.clusterName });
    new cdk.CfnOutput(this, 'SimulatorService', { value: simulator.service.serviceName });
    new cdk.CfnOutput(this, 'TableName', { value: this.table.tableName });
    new cdk.CfnOutput(this, 'TelemetryQueueUrl', { value: this.telemetryQueue.queueUrl });
    new cdk.CfnOutput(this, 'TelemetryDlqUrl', { value: telemetryDlq.queueUrl });
  }

  /**
   * A Lambda for a handler in services/src/handlers, with the project defaults:
   * Node 22 on arm64, esbuild bundling, and logs that expire after a week.
   * Construct ids (`<id>` and `<id>Logs`) determine CloudFormation logical ids,
   * so don't rename them for deployed functions.
   */
  private serviceFunction(
    id: string,
    handlerFile: string,
    props: { timeout: cdk.Duration },
  ): NodejsFunction {
    // Explicit log group so logs expire instead of being retained (and billed) forever.
    const logGroup = new logs.LogGroup(this, `${id}Logs`, {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // NodejsFunction bundles the TypeScript entry with esbuild at synth time.
    // @aws-sdk/* is left out of the bundle: the Node 22 runtime already provides it.
    return new NodejsFunction(this, id, {
      entry: path.join(REPO_ROOT, 'services', 'src', 'handlers', handlerFile),
      handler: 'handler',
      // npm workspaces: one lockfile at the repo root. projectRoot defaults to its
      // directory, which contains the entry file, shared/, and esbuild.
      depsLockFilePath: path.join(REPO_ROOT, 'package-lock.json'),
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64, // Graviton: cheaper per GB-second
      memorySize: 256,
      timeout: props.timeout,
      logGroup,
      // Minify to cut cold-start parse time (zod alone is ~730 KB unminified);
      // source maps keep stack traces readable. Node only applies them with this flag.
      bundling: { minify: true, sourceMap: true },
      environment: {
        TABLE_NAME: this.table.tableName,
        NODE_OPTIONS: '--enable-source-maps',
      },
    });
  }
}
