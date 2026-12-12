/* The object store (architecture.md: Cloudflare R2 in production, RustFS locally), reached through the S3 API.
   The bucket is private: the browser uploads with a presigned PUT whose signature fixes the Content-Type, and reads
   with short-lived presigned GETs. Every key starts with `ws/<workspace id>/` (rules/media storageKeys).

   Presigning uses the real time, never the app clock: the storage server checks the signature against its own clock. */
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type PresignedPut = { url: string; headers: Record<string, string> };

export interface ObjectStore {
  /** A URL the browser PUTs one file to. The Content-Type header must be sent exactly as given. */
  presignPut(key: string, opts: { mime: string; expiresIn: number; signingDate?: Date }): Promise<PresignedPut>;
  /** A URL that reads the file for `expiresIn` seconds. `filename` sets how a download is named. */
  presignGet(key: string, opts: { expiresIn: number; filename?: string }): Promise<string>;
  /** Size and type of a stored object, or null when there is none. */
  head(key: string): Promise<{ bytes: number; mime: string | null } | null>;
  /** The whole object (callers check the size with head() first), or null. */
  get(key: string): Promise<Buffer | null>;
  /** The first bytes of an object (type sniffing), or null. */
  getRange(key: string, bytes: number): Promise<Buffer | null>;
  put(key: string, body: Buffer, mime: string): Promise<void>;
  delete(keys: string[]): Promise<void>;
}

export type S3StoreConfig = {
  endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean;
  /** Where browsers reach storage, when it differs from `endpoint` (the host is part of a presigned URL's signature). */
  publicEndpoint?: string;
};

const isMissing = (e: unknown) => {
  const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return err?.name === "NoSuchKey" || err?.name === "NotFound" || err?.$metadata?.httpStatusCode === 404;
};

export class S3ObjectStore implements ObjectStore {
  readonly client: S3Client;
  /** Signs the URLs browsers use (same as `client` unless a public endpoint is set). */
  private readonly signer: S3Client;
  constructor(readonly config: S3StoreConfig) {
    this.client = this.make(config.endpoint);
    this.signer = config.publicEndpoint && config.publicEndpoint !== config.endpoint ? this.make(config.publicEndpoint) : this.client;
  }

  private make(endpoint: string) {
    const config = this.config;
    return new S3Client({
      endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      // R2 and RustFS don't need the newer default checksums on every request; a presigned PUT from a browser can't send them.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  private get bucket() {
    return this.config.bucket;
  }

  async presignPut(key: string, opts: { mime: string; expiresIn: number; signingDate?: Date }): Promise<PresignedPut> {
    const cmd = new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: opts.mime });
    const url = await getSignedUrl(this.signer, cmd, {
      expiresIn: opts.expiresIn,
      signableHeaders: new Set(["content-type"]),
      ...(opts.signingDate ? { signingDate: opts.signingDate } : {}),
    });
    return { url, headers: { "content-type": opts.mime } };
  }

  presignGet(key: string, opts: { expiresIn: number; filename?: string }): Promise<string> {
    const cmd = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ...(opts.filename ? { ResponseContentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(opts.filename)}` } : {}),
    });
    return getSignedUrl(this.signer, cmd, { expiresIn: opts.expiresIn });
  }

  async head(key: string) {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { bytes: Number(r.ContentLength ?? 0), mime: r.ContentType ?? null };
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
  }

  private async read(key: string, range?: string): Promise<Buffer | null> {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, ...(range ? { Range: range } : {}) }));
      if (!r.Body) return Buffer.alloc(0);
      return Buffer.from(await r.Body.transformToByteArray());
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
  }

  get(key: string) {
    return this.read(key);
  }

  getRange(key: string, bytes: number) {
    return this.read(key, `bytes=0-${bytes - 1}`);
  }

  async put(key: string, body: Buffer, mime: string) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: mime }));
  }

  async delete(keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      const chunk = keys.slice(i, i + 1000);
      if (!chunk.length) continue;
      await this.client.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true } }));
    }
  }

  /** Dev, tests and first set-up: makes the bucket if it is missing and lets only our web origins PUT and GET from a browser. */
  async ensureBucket(origins: string[]) {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (e) {
      if (!isMissing(e)) throw e;
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
    await this.client.send(
      new PutBucketCorsCommand({
        Bucket: this.bucket,
        CORSConfiguration: {
          CORSRules: [{ AllowedOrigins: origins, AllowedMethods: ["PUT", "GET", "HEAD"], AllowedHeaders: ["content-type"], ExposeHeaders: ["ETag"], MaxAgeSeconds: 3600 }],
        },
      }),
    );
  }
}

/** In-memory store for unit tests and the API tests that don't need real storage. Presigned URLs look like
 *  `memory://<key>?expires=<ms>&type=<mime>`; `receive(url, body, mime)` plays the browser's PUT and enforces both. */
export class MemoryObjectStore implements ObjectStore {
  objects = new Map<string, { body: Buffer; mime: string }>();
  now = () => Date.now();

  async presignPut(key: string, opts: { mime: string; expiresIn: number; signingDate?: Date }) {
    const from = opts.signingDate?.getTime() ?? this.now();
    return { url: `memory://${key}?expires=${from + opts.expiresIn * 1000}&type=${encodeURIComponent(opts.mime)}`, headers: { "content-type": opts.mime } };
  }

  /** The browser's PUT: refused (like S3 with a 403) when the link expired or the Content-Type differs from the signed one. */
  receive(url: string, body: Buffer, mime: string): { ok: boolean; status: number } {
    const u = new URL(url.replace("memory://", "http://memory/"));
    if (Number(u.searchParams.get("expires")) < this.now()) return { ok: false, status: 403 };
    if (u.searchParams.get("type") !== mime) return { ok: false, status: 403 };
    this.objects.set(decodeURIComponent(u.pathname.slice(1)), { body, mime });
    return { ok: true, status: 200 };
  }

  async presignGet(key: string, opts: { expiresIn: number }) {
    return `memory://${key}?expires=${this.now() + opts.expiresIn * 1000}`;
  }

  async head(key: string) {
    const o = this.objects.get(key);
    return o ? { bytes: o.body.length, mime: o.mime } : null;
  }

  async get(key: string) {
    return this.objects.get(key)?.body ?? null;
  }

  async getRange(key: string, bytes: number) {
    return this.objects.get(key)?.body.subarray(0, bytes) ?? null;
  }

  async put(key: string, body: Buffer, mime: string) {
    this.objects.set(key, { body, mime });
  }

  async delete(keys: string[]) {
    for (const k of keys) this.objects.delete(k);
  }
}
