// ============================================================================
// Production Cloud Object Storage (S3/R2 SigV4) & Remote KMS Adapters
// ============================================================================

import { createHash, createHmac } from 'crypto';
import path from 'path';
import type {
  KmsKeyWrapper,
  ObjectStorageClient,
} from './passport-purge.worker';
import {
  EnvMasterKmsWrapper,
  LocalEncryptedObjectStorage,
} from './local-vault-adapters';

export interface S3SigV4Config {
  endpoint: string; // e.g. https://s3.eu-central-1.amazonaws.com or Cloudflare R2 endpoint
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  fetchImpl?: typeof fetch;
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

/**
 * Zero-dependency S3-compatible private bucket client signed with AWS SigV4.
 * Works across AWS S3, Cloudflare R2, Google Cloud Storage (S3 interop), and MinIO.
 */
export class S3SigV4ObjectStorage implements ObjectStorageClient {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly config: S3SigV4Config) {
    this.fetchFn = config.fetchImpl ?? fetch;
  }

  async putEncryptedObject(key: string, body: Buffer): Promise<void> {
    const res = await this.signedRequest('PUT', key, body);
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      throw new Error(`S3 PUT failed (${res.status}): ${msg}`);
    }
  }

  async deleteObject(key: string): Promise<void> {
    const res = await this.signedRequest('DELETE', key, Buffer.alloc(0));
    if (!res.ok && res.status !== 404) {
      const msg = await res.text().catch(() => '');
      throw new Error(`S3 DELETE failed (${res.status}): ${msg}`);
    }
  }

  buildSignedHeaders(method: 'PUT' | 'DELETE', key: string, body: Buffer, now = new Date()): {
    url: string;
    headers: Record<string, string>;
  } {
    const safeKey = key.replace(/^\/+/, '');
    if (safeKey.includes('..')) {
      throw new Error('Invalid S3 object key traversal.');
    }

    const parsed = new URL(this.config.endpoint);
    const basePath = parsed.pathname.replace(/\/$/, '');
    const canonicalUri = `${basePath}/${this.config.bucket}/${safeKey
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`;
    const url = `${parsed.origin}${canonicalUri}`;

    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(body);

    const canonicalHeaders =
      `host:${parsed.host}\n` +
      `x-amz-content-sha256:${payloadHash}\n` +
      `x-amz-date:${amzDate}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

    const canonicalRequest = [
      method,
      canonicalUri,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.config.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.config.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.config.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = createHmac('sha256', kSigning)
      .update(stringToSign)
      .digest('hex');

    const authorization =
      `AWS4-HMAC-SHA256 Credential=${this.config.accessKeyId}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return {
      url,
      headers: {
        Authorization: authorization,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        ...(method === 'PUT' ? { 'Content-Type': 'application/octet-stream' } : {}),
      },
    };
  }

  private async signedRequest(
    method: 'PUT' | 'DELETE',
    key: string,
    body: Buffer
  ): Promise<Response> {
    const { url, headers } = this.buildSignedHeaders(method, key, body);
    return this.fetchFn(url, {
      method,
      headers,
      ...(method === 'PUT' ? { body: new Uint8Array(body) } : {}),
    });
  }
}

/**
 * Remote HTTP KMS / Vault Transit Key Wrapper for zero-local-master-key deployments.
 */
export class HttpKmsKeyWrapper implements KmsKeyWrapper {
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly baseUrl: string,
    private readonly bearerToken: string,
    private readonly keyName = 'redsea-passport-kek',
    fetchImpl?: typeof fetch
  ) {
    this.fetchFn = fetchImpl ?? fetch;
  }

  async wrapDataKey(plainDek: Buffer): Promise<string> {
    const res = await this.fetchFn(
      `${this.baseUrl.replace(/\/$/, '')}/v1/transit/encrypt/${this.keyName}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plaintext: plainDek.toString('base64') }),
      }
    );
    if (!res.ok) {
      throw new Error(`Remote KMS wrap failed (${res.status})`);
    }
    const json = (await res.json()) as { data?: { ciphertext?: string } };
    if (!json.data?.ciphertext) {
      throw new Error('Malformed remote KMS wrap response.');
    }
    return json.data.ciphertext;
  }

  async unwrapDataKey(wrappedDek: string): Promise<Buffer> {
    const res = await this.fetchFn(
      `${this.baseUrl.replace(/\/$/, '')}/v1/transit/decrypt/${this.keyName}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ciphertext: wrappedDek }),
      }
    );
    if (!res.ok) {
      throw new Error(`Remote KMS unwrap failed (${res.status})`);
    }
    const json = (await res.json()) as { data?: { plaintext?: string } };
    if (!json.data?.plaintext) {
      throw new Error('Malformed remote KMS unwrap response.');
    }
    return Buffer.from(json.data.plaintext, 'base64');
  }
}

export function createPermitVaultAdapters(env: NodeJS.ProcessEnv): {
  storage: ObjectStorageClient;
  kms: KmsKeyWrapper;
  mode: string;
} {
  const useS3 =
    env.PERMIT_STORAGE_DRIVER === 's3' &&
    Boolean(
      env.PERMIT_S3_ENDPOINT &&
        env.PERMIT_S3_BUCKET &&
        env.PERMIT_S3_ACCESS_KEY_ID &&
        env.PERMIT_S3_SECRET_ACCESS_KEY
    );

  const storage: ObjectStorageClient = useS3
    ? new S3SigV4ObjectStorage({
        endpoint: env.PERMIT_S3_ENDPOINT!,
        bucket: env.PERMIT_S3_BUCKET!,
        region: env.PERMIT_S3_REGION ?? 'eu-central-1',
        accessKeyId: env.PERMIT_S3_ACCESS_KEY_ID!,
        secretAccessKey: env.PERMIT_S3_SECRET_ACCESS_KEY!,
      })
    : new LocalEncryptedObjectStorage(
        path.resolve(process.cwd(), '.vault_permits')
      );

  const useRemoteKms = Boolean(env.KMS_HTTP_ENDPOINT && env.KMS_HTTP_TOKEN);
  const masterKey =
    env.PERMIT_VAULT_MASTER_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const kms: KmsKeyWrapper = useRemoteKms
    ? new HttpKmsKeyWrapper(
        env.KMS_HTTP_ENDPOINT!,
        env.KMS_HTTP_TOKEN!,
        env.KMS_KEY_NAME
      )
    : new EnvMasterKmsWrapper(masterKey);

  return {
    storage,
    kms,
    mode: `${useS3 ? 's3-sigv4' : 'local-fs'}+${useRemoteKms ? 'remote-kms' : 'env-aes256'}`,
  };
}
