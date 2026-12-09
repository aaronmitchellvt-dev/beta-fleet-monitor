import * as fs from 'node:fs';
import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib/core';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';

export interface WebHostingProps {
  /** The SPA build output: `_shell.html` plus hashed files in `assets/` (web/dist/client). */
  readonly distPath: string;
}

/**
 * Static hosting for the dashboard: a private S3 bucket behind CloudFront.
 *
 * - The bucket blocks all public access; CloudFront reads it through Origin Access
 *   Control (a bucket policy that trusts only this distribution).
 * - A CloudFront Function serves `/_shell.html` for client-side routes, so a deep link
 *   like /aircraft/A-103 loads the app and TanStack Router renders the page.
 * - Hashed assets are cached for a year; the shell is never cached, so a deploy is
 *   picked up on the next page load.
 */
export class WebHosting extends Construct {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: WebHostingProps) {
    super(scope, id);

    if (!fs.existsSync(path.join(props.distPath, '_shell.html'))) {
      throw new Error(
        `No web build at ${props.distPath}. Run \`npm run build -w web\` from the repo root first.`,
      );
    }

    this.bucket = new s3.Bucket(this, 'Bucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // Dev/portfolio project: the bucket only holds build output, which CI recreates.
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Runs at the edge on every viewer request, before the cache lookup (so the cache
    // key is the rewritten URI). A path whose last segment has no file extension is a
    // client-side route: serve the SPA shell. Real files (assets, favicon) pass through,
    // so a missing asset is still a 403/404 instead of a misleading 200 HTML page.
    const spaRewrite = new cloudfront.Function(this, 'SpaRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var request = event.request;
  var lastSegment = request.uri.split('/').pop();
  if (lastSegment.indexOf('.') === -1) {
    request.uri = '/_shell.html';
  }
  return request;
}`),
    });

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: 'Beta Fleet Monitor dashboard',
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        // Honors the Cache-Control headers set on upload below.
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        // HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, ...
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        functionAssociations: [
          { function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      // North America and Europe edge locations only: the cheapest price class.
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
    });

    // BucketDeployment copies a local folder into the bucket during `cdk deploy`
    // (CDK uploads it as an asset; a Lambda-backed custom resource syncs it).
    // Two deployments because the two kinds of file need different Cache-Control.
    // Neither prunes: deleting old hashed assets would break browsers that still have
    // the previous shell open. They're small, so leftovers cost ~nothing.
    //
    // Both share one CDK-provided Lambda. Give it an explicit log group: otherwise CDK
    // creates one after the function, and it can race the log group Lambda creates
    // itself ("A conflicting operation is currently in progress"). With this, the
    // function depends on the log group, so it's created first. Shared by both
    // deployments because they use the same function.
    const deployLogs = new logs.LogGroup(this, 'DeployLogs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const assets = new s3deploy.BucketDeployment(this, 'DeployAssets', {
      sources: [s3deploy.Source.asset(path.join(props.distPath, 'assets'))],
      destinationBucket: this.bucket,
      destinationKeyPrefix: 'assets/',
      // File names contain a content hash, so a changed file gets a new name.
      cacheControl: [
        s3deploy.CacheControl.setPublic(),
        s3deploy.CacheControl.maxAge(cdk.Duration.days(365)),
        s3deploy.CacheControl.immutable(),
      ],
      prune: false,
      logGroup: deployLogs,
    });

    const shell = new s3deploy.BucketDeployment(this, 'DeployShell', {
      sources: [s3deploy.Source.asset(props.distPath, { exclude: ['assets'] })],
      destinationBucket: this.bucket,
      cacheControl: [s3deploy.CacheControl.noCache()],
      prune: false,
      // Clear any cached copy at the edge after uploading the new shell.
      distribution: this.distribution,
      distributionPaths: ['/_shell.html'],
      logGroup: deployLogs,
    });
    // Upload the assets first, so the new shell never references a file not there yet.
    shell.node.addDependency(assets);
  }

  /** The dashboard's origin, e.g. https://d123.cloudfront.net (for CORS). */
  get origin(): string {
    return `https://${this.distribution.distributionDomainName}`;
  }
}
