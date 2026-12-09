import * as cdk from 'aws-cdk-lib/core';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface CiStackProps extends cdk.StackProps {
  /** `owner/repo` on GitHub. */
  readonly githubRepo: string;
  /**
   * GitHub's numeric IDs for the owner and the repo. GitHub puts them in the token's
   * `sub` claim (`repo:owner@ownerId/repo@repoId:...`). They never change, so if the
   * repo were deleted and someone recreated `owner/repo`, their tokens wouldn't match.
   */
  readonly githubOwnerId: number;
  readonly githubRepoId: number;
  /** The only branch whose workflows may deploy. */
  readonly deployBranch: string;
  /** The app stack the deploy workflow reads outputs from. */
  readonly appStackName: string;
}

/**
 * Lets GitHub Actions deploy without stored AWS keys (OIDC federation).
 *
 * Each workflow run gets a short-lived token signed by GitHub, whose claims say which
 * repo and branch it's for. IAM trusts GitHub's OIDC provider and exchanges a matching
 * token for temporary credentials of the deploy role (~1 hour).
 *
 * Deployed once by hand (`cdk deploy BetaFleetMonitorCi`): it must exist before CI can
 * deploy, and a pipeline shouldn't be able to widen its own permissions.
 */
export class CiStack extends cdk.Stack {
  public readonly deployRole: iam.Role;

  constructor(scope: Construct, id: string, props: CiStackProps) {
    super(scope, id, props);

    // One per account for this URL. IAM verifies GitHub's certificate itself,
    // so no thumbprints are needed.
    const github = new iam.OidcProviderNative(this, 'GitHubOidc', {
      url: 'https://token.actions.githubusercontent.com',
      clientIds: ['sts.amazonaws.com'],
    });

    const [owner, repo] = props.githubRepo.split('/');
    this.deployRole = new iam.Role(this, 'GitHubDeployRole', {
      description: `GitHub Actions deploys from ${props.githubRepo} (${props.deployBranch})`,
      // Only tokens minted for this repo's deploy branch, intended for AWS STS.
      // Pull requests (refs/pull/...) and forks have a different `sub`, so they can't.
      assumedBy: new iam.WebIdentityPrincipal(github.oidcProviderArn, {
        StringEquals: {
          'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          'token.actions.githubusercontent.com:sub': `repo:${owner}@${props.githubOwnerId}/${repo}@${props.githubRepoId}:ref:refs/heads/${props.deployBranch}`,
        },
      }),
      maxSessionDuration: cdk.Duration.hours(1),
    });

    // Least privilege: the role can't touch resources itself. It can only assume the
    // roles `cdk bootstrap` created, which `cdk deploy` uses anyway: publish assets
    // (S3 files, ECR images), read context (lookup), and hand the template to
    // CloudFormation (deploy). Their names are fixed by the default bootstrap qualifier.
    const bootstrapRoles = ['deploy', 'file-publishing', 'image-publishing', 'lookup'].map(
      (kind) =>
        `arn:${this.partition}:iam::${this.account}:role/cdk-hnb659fds-${kind}-role-${this.account}-${this.region}`,
    );
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({ actions: ['sts:AssumeRole'], resources: bootstrapRoles }),
    );

    // The workflow reads the app stack's ApiUrl output to build the dashboard.
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['cloudformation:DescribeStacks'],
        resources: [
          `arn:${this.partition}:cloudformation:${this.region}:${this.account}:stack/${props.appStackName}/*`,
        ],
      }),
    );

    new cdk.CfnOutput(this, 'DeployRoleArn', { value: this.deployRole.roleArn });
  }
}
