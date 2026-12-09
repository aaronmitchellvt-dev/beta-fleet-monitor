import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CiStack } from '../lib/ci-stack';

let template: Template;
beforeAll(() => {
  const app = new cdk.App();
  const stack = new CiStack(app, 'TestCi', {
    env: { account: '123456789012', region: 'us-east-1' },
    githubRepo: 'octo/repo',
    githubOwnerId: 111,
    githubRepoId: 222,
    deployBranch: 'main',
    appStackName: 'AppStack',
  });
  template = Template.fromStack(stack);
});

test('trusts GitHub OIDC tokens only for the main branch of this repo', () => {
  template.hasResourceProperties('AWS::IAM::OIDCProvider', {
    Url: 'https://token.actions.githubusercontent.com',
    ClientIdList: ['sts.amazonaws.com'],
  });
  template.hasResourceProperties('AWS::IAM::Role', {
    AssumeRolePolicyDocument: {
      Statement: [
        Match.objectLike({
          Action: 'sts:AssumeRoleWithWebIdentity',
          Condition: {
            StringEquals: {
              'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
              'token.actions.githubusercontent.com:sub': 'repo:octo@111/repo@222:ref:refs/heads/main',
            },
          },
        }),
      ],
    },
    MaxSessionDuration: 3600,
  });
});

test('can only assume the CDK bootstrap roles and read the app stack', () => {
  const policies = Object.values(template.findResources('AWS::IAM::Policy'));
  expect(policies).toHaveLength(1);
  const statements = policies[0].Properties.PolicyDocument.Statement;
  expect(statements).toHaveLength(2);

  const [assume, describe] = statements;
  expect(assume.Action).toBe('sts:AssumeRole');
  const roleNames = assume.Resource.map((arn: { 'Fn::Join': [string, unknown[]] }) =>
    arn['Fn::Join'][1].filter((part) => typeof part === 'string').join(''), // drops the partition token
  );
  expect(roleNames).toEqual([
    'arn::iam::123456789012:role/cdk-hnb659fds-deploy-role-123456789012-us-east-1',
    'arn::iam::123456789012:role/cdk-hnb659fds-file-publishing-role-123456789012-us-east-1',
    'arn::iam::123456789012:role/cdk-hnb659fds-image-publishing-role-123456789012-us-east-1',
    'arn::iam::123456789012:role/cdk-hnb659fds-lookup-role-123456789012-us-east-1',
  ]);

  expect(describe.Action).toBe('cloudformation:DescribeStacks');
  expect(JSON.stringify(describe.Resource)).toContain(':stack/AppStack/*');
});
