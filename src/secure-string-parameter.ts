import { randomUUID } from 'crypto';
import { CustomResource, ITaggable, RemovalPolicy, Resource, Stack, TagManager, TagType } from 'aws-cdk-lib';
import { Effect, Grant, IGrantable, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Alias, IAlias, IKey, Key } from 'aws-cdk-lib/aws-kms';
import { IFunction } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { IStringParameter, ParameterDataType, ParameterOptions, ParameterReference, StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { SecureStringParameterHandlerFunction } from './lambda/secure-string-parameter-handler-function';
import { SecureStringParameterResourceProperties } from './lambda/secure-string-parameter-handler.lambda';
import { arnForParameterName } from './util';

/**
 * The type of the stringValue.
 */
export enum ValueType {
  /**
   * Indicates that the value of this parameter is encrypted with a kms key.
   */
  ENCRYPTED = 'encrypted',
  /**
   * Indicates that the value of this parameter is in plain text.
   */
  PLAINTEXT = 'plaintext',
}

export type CamelCase<T> = { [K in keyof T as Uncapitalize<K & string>]: T[K]; };

interface StackTag {
  Key: string;
  Value: string;
}

interface BaseProps extends ParameterOptions {
  /**
   * The value of the parameter. It may not reference another parameter and ``{{}}`` cannot be used in the value.
   */
  readonly stringValue: string;
  /**
   * The data type of the parameter value. Only `text` is allowed.
   * @default ParameterDataType.TEXT
   */
  readonly dataType?: ParameterDataType.TEXT;
  /**
   * The type of the parameter. Only `SecureString` is allowed.
   * @default 'SecureString'
   */
  readonly type?: string;
  /**
   * Policy to apply when the parameter is removed from this stack.
   * @default RemovalPolicy.DESTROY
   */
  readonly removalPolicy?: RemovalPolicy;
}

export interface EncryptedSecureStringParameterProps extends BaseProps {
  /**
   * The encryption key that is used to encrypt this parameter.
   * */
  readonly encryptionKey: IKey;
  /**
   * The type of the stringValue. Use type `encrypted` if the value is encrypted with a kms key.
   *
   * **WARNING:** If you use `plaintext`, the unecrypted value of the parameter is visible to anyone who has access to cloudformation or deploy artifacts.
   */
  readonly valueType: ValueType.ENCRYPTED;
}

export interface PlainTextSecureStringParameterProps extends BaseProps {
  /**
   * The encryption key that is used to encrypt this parameter.
   * @default alias/aws/ssm
   * */
  readonly encryptionKey?: IKey;
  /**
   * The type of the stringValue. Use type `encrypted` if the value is encrypted with a kms key.
   *
   * **WARNING:** If you use `plaintext`, the unecrypted value of the parameter is visible to anyone who has access to cloudformation or deploy artifacts.
   */
  readonly valueType: ValueType.PLAINTEXT;
}

export type SecureStringParameterProps = EncryptedSecureStringParameterProps | PlainTextSecureStringParameterProps;

/**
 * Creates a new SecureString SSM Parameter.
 *
 * If the valueType property is set to `encrypted`, the actual SSM SecureString Parameter will be created with a decrypted value from the stringValue property.
 * @resource Custom::SecureStringParameter
 */
export class SecureStringParameter extends Resource implements IStringParameter, ITaggable {
  private readonly eventHandler: IFunction;
  private readonly provider: Provider;
  private stringParameter?: IStringParameter;
  readonly tags: TagManager;
  /**
   * The encryption key that is used to encrypt this parameter.
   *
   * @attribute
   */
  readonly encryptionKey?: IKey;
  readonly parameterArn: string;
  readonly parameterName: string;
  readonly parameterType: string;
  readonly stringValue: string;
  /**
   * Reference object for this parameter (compat with newer CDK).
   */
  get parameterRef(): ParameterReference {
    return {
      parameterName: this.parameterName,
      parameterArn: this.parameterArn,
    };
  }
  /**
   * The type of the stringValue.
   */
  readonly valueType: ValueType;

  constructor(scope: Construct, id: string, props: SecureStringParameterProps) {
    super(scope, id);

    this.tags = new TagManager(TagType.MAP, 'Custom::SecureStringParameter');
    // We need to manually add tags from StackProps.
    // Tags added with Tags.of(scope).add() are handled automatically.
    Stack.of(this).tags.renderTags()?.forEach((tag: StackTag) => {
      this.tags.setTag(tag.Key, tag.Value);
    });

    this.valueType = props.valueType;
    this.encryptionKey = props.encryptionKey;
    this.stringValue = props.stringValue;
    this.parameterType = 'SecureString';
    this.parameterName = props.parameterName ?? randomUUID();
    this.parameterArn = arnForParameterName(this, this.parameterName, { simpleName: props.simpleName });

    this.eventHandler = this.getOrCreateHandler();

    if (this.encryptionKey) {
      const isIAlias = (key: IKey): key is IAlias => 'aliasTargetKey' in key;
      const isAlias = (key: IKey): key is Alias => key instanceof Alias;
      const getKey = (key: IKey): IKey => {
        if (isAlias(key)) return key.aliasTargetKey;
        if (isIAlias(key)) return Key.fromLookup(this, 'key', { aliasName: key.aliasName });
        return key;
      };
      const key = getKey(this.encryptionKey);
      this.eventHandler.addToRolePolicy(
        new PolicyStatement({
          effect: Effect.ALLOW,
          resources: [key.keyArn],
          actions: ['kms:Decrypt', 'kms:Encrypt'],
        }),
      );
    }

    this.provider = this.getOrCreateProvider();

    const properties: CamelCase<SecureStringParameterResourceProperties> = {
      allowedPattern: props.allowedPattern,
      description: props.description,
      encryptionKey: this.encryptionKey?.keyId,
      name: this.parameterName,
      tags: this.tags.renderedTags as unknown as Record<string, string> | undefined,
      tier: props.tier,
      value: this.stringValue,
      valueType: this.valueType,
    };

    new CustomResource(this, id, {
      serviceToken: this.provider.serviceToken,
      resourceType: 'Custom::SecureStringParameter',
      removalPolicy: props.removalPolicy,
      properties,
      pascalCaseProperties: true,
    });
  }

  grantRead(grantee: IGrantable): Grant {
    return this.asStringParameter().grantRead(grantee);
  }

  grantWrite(grantee: IGrantable): Grant {
    return this.asStringParameter().grantWrite(grantee);
  }

  /**
   * Returns this parameter as a native StringParameter.
   */
  asStringParameter(): IStringParameter {
    if (!this.stringParameter) {
      this.stringParameter = StringParameter.fromSecureStringParameterAttributes(this, 'StringParameter', {
        parameterName: this.parameterName,
      });
    }
    return this.stringParameter;
  }

  private getOrCreateHandler(): IFunction {
    const id = 'SecureStringParameterCustomResourceHandler';
    const stack = Stack.of(this);
    const existing = stack.node.tryFindChild(id);
    if (existing) return existing as IFunction;
    const eventHandler = new SecureStringParameterHandlerFunction(stack, id, {
      initialPolicy: [new PolicyStatement({
        effect: Effect.ALLOW,
        resources: ['*'], // Must allow * to handle parameter name changes
        actions: [
          'ssm:PutParameter',
          'ssm:DeleteParameter',
          'ssm:GetParameters',
          'ssm:ListTagsForResource',
          'ssm:AddTagsToResource',
          'ssm:RemoveTagsFromResource',
        ],
      })],
      logGroup: new LogGroup(this, 'SecureStringParameterHandlerLogGroup', {
        retention: RetentionDays.ONE_WEEK,
      }),
    });
    return eventHandler;
  }

  private getOrCreateProvider(): Provider {
    const id = 'SecureStringParameterCustomResourceProvider';
    const stack = Stack.of(this);
    const existing = stack.node.tryFindChild(id);
    if (existing) return existing as Provider;
    const provider = new Provider(stack, id, {
      onEventHandler: this.eventHandler,
      logGroup: new LogGroup(this, 'SecureStringParameterProviderLogGroup', {
        retention: RetentionDays.ONE_WEEK,
      }),
    });
    return provider;
  }
}
