import { awscdk } from 'projen';
import { NodePackageManager, UpgradeDependenciesSchedule, YarnNodeLinker } from 'projen/lib/javascript';

const project = new awscdk.AwsCdkConstructLibrary({
  author: 'Matti Saikkonen',
  authorAddress: 'matti.saikkonen@gmail.com',
  name: 'cdk-secure-string-parameter',
  description: 'SecureStringParameter Custom Resource for CDK. Enables storing encrypted secrets in version control and using those values in creating SSM SecureString Parameters',
  keywords: ['secure string parameter', 'securestring', 'stringparameter', 'parameter store', 'cdk', 'ssm', 'encrypted'],
  repositoryUrl: 'https://github.com/Saigonen/cdk-secure-string-parameter',
  defaultReleaseBranch: 'main',
  npmTrustedPublishing: true,
  stability: 'experimental',
  projenrcTs: true,
  packageManager: NodePackageManager.YARN_BERRY,
  yarnBerryOptions: {
    version: '4.19.0',
    yarnRcOptions: {
      nodeLinker: YarnNodeLinker.NODE_MODULES,
      enableImmutableInstalls: false,
    },
  },
  buildWorkflowOptions: {
    env: {
      YARN_ENABLE_IMMUTABLE_INSTALLS: 'true',
    },
  },
  gitignore: [
    'cdk.out',
    '.vscode',
  ],
  pullRequestTemplate: false,
  cdkVersion: '2.227.0',
  constructsVersion: '10.5.1',
  jsiiVersion: '~6.0.0',
  jestOptions: {},
  integrationTestAutoDiscover: false,
  depsUpgradeOptions: {
    workflowOptions: {
      schedule: UpgradeDependenciesSchedule.MONTHLY,
    },
  },
  lambdaOptions: {
    runtime: awscdk.LambdaRuntime.NODEJS_22_X,
    bundlingOptions: {
      sourcemap: true,
    },
  },
  devDeps: [
    '@aws-sdk/client-kms',
    '@aws-sdk/client-ssm',
    '@commitlint/cli',
    '@commitlint/config-conventional',
    '@types/aws-lambda',
    'husky',
  ],
  deps: [
  ],
  peerDeps: [
  ],
  bundledDeps: [
  ],
});

project.addDevDeps('@stylistic/eslint-plugin@^3.1.0');
project.setScript('prepare', 'husky');

const yarnrc = project.tryFindFile('.yarnrc.yml');
if (yarnrc) {
  yarnrc.readonly = false;
}

project.addPackageIgnore('cdk.out');

project.synth();