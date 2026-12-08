import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib/core';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as logs from 'aws-cdk-lib/aws-logs';
import type * as sqs from 'aws-cdk-lib/aws-sqs';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import { Construct } from 'constructs';

export interface SimulatorProps {
  /** Where the simulator publishes telemetry and session events. */
  queue: sqs.IQueue;
  /** Running tasks: 1 = always on, 0 = paused (costs nothing). */
  desiredCount: number;
  /** Seconds between simulation ticks. */
  tickSeconds: number;
}

/**
 * The fleet simulator as an always-on ECS service on Fargate Spot.
 *
 * - Cluster: a logical grouping of services (no machines to manage on Fargate).
 * - Task definition: the container spec, like a docker-compose service.
 * - Service: keeps `desiredCount` tasks running, replacing any that stop.
 *
 * Networking without a NAT gateway (~$33/month): the task runs in a public subnet
 * with a public IP so it can reach SQS and ECR, and its security group allows no
 * inbound traffic at all, so nothing can connect to it.
 */
export class Simulator extends Construct {
  public readonly service: ecs.FargateService;

  constructor(scope: Construct, id: string, props: SimulatorProps) {
    super(scope, id);

    // VPC, subnets, route tables and the internet gateway are free; NAT gateways
    // and interface endpoints are what cost money, and there are none.
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [{ name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 }],
    });

    const cluster = new ecs.Cluster(this, 'Cluster', {
      vpc,
      // Lets services use the FARGATE and FARGATE_SPOT capacity providers.
      enableFargateCapacityProviders: true,
      // Container Insights is a paid CloudWatch feature; off for a portfolio project.
      containerInsightsV2: ecs.ContainerInsights.DISABLED,
    });

    const taskDefinition = new ecs.FargateTaskDefinition(this, 'TaskDef', {
      cpu: 256, // 0.25 vCPU: the smallest Fargate size
      memoryLimitMiB: 512,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.ARM64, // Graviton: cheaper, like the Lambdas
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });

    const logGroup = new logs.LogGroup(this, 'Logs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    taskDefinition.addContainer('simulator', {
      // CDK builds this image locally with Docker at deploy time and pushes it to the
      // ECR repository created by `cdk bootstrap`. Context = repo root (workspaces);
      // the root .dockerignore limits it to what the Dockerfile needs.
      image: ecs.ContainerImage.fromAsset(path.join(__dirname, '..', '..'), {
        file: 'simulator/Dockerfile',
        platform: Platform.LINUX_ARM64,
      }),
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: 'simulator' }),
      environment: {
        QUEUE_URL: props.queue.queueUrl,
        TICK_SECONDS: String(props.tickSeconds),
      },
      // Time between SIGTERM and SIGKILL: enough to close open charging sessions.
      stopTimeout: cdk.Duration.seconds(30),
    });

    // Task role: what the simulator's code may do. (The execution role, which pulls
    // the image and writes logs, is created and granted by CDK automatically.)
    props.queue.grantSendMessages(taskDefinition.taskRole);

    this.service = new ecs.FargateService(this, 'Service', {
      cluster,
      taskDefinition,
      desiredCount: props.desiredCount,
      // Spot: spare AWS capacity at ~70% off. AWS may reclaim it with a 2-minute
      // warning (SIGTERM); the service then starts a replacement. Fine for a simulator.
      capacityProviderStrategies: [{ capacityProvider: 'FARGATE_SPOT', weight: 1 }],
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      // Stop the old task before starting the new one on deploys, so two simulators
      // never run at once (they would emit conflicting session events).
      minHealthyPercent: 0,
      maxHealthyPercent: 100,
      // If new tasks keep failing to start, roll back to the last working version.
      circuitBreaker: { enable: true, rollback: true },
    });
  }
}
