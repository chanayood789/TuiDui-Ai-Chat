import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { BlobAccess, R2Settings } from "@/src/config";
import {
  buildObjectKey,
  contentDispositionInline,
  isTrustedFileUrl,
  isVercelBlobUrl,
  joinPublicUrl,
  legacyBlobOwnedBy,
  objectKeyBelongsToUser,
  objectKeyFromRef,
  type StoredRef,
} from "@/src/files/names";

export type { StoredRef } from "@/src/files/names";

export const PRESIGN_TTL_SECONDS = 10 * 60;

export interface StoredBlob {
  stored: boolean;
  url: string | null;
  pathname: string | null;
  provider: "r2" | "vercel-blob" | "none";
}

export interface OpenFileInput extends StoredRef {
  userId: string;
  filename?: string | null;
  contentType?: string | null;
}

export type OpenedObject =
  | { kind: "redirect"; url: string }
  | { kind: "stream"; stream: ReadableStream<Uint8Array>; contentType: string; filename: string };

export interface FileStore {
  provider: StoredBlob["provider"];
  save(input: { userId: string; filename: string; bytes: Uint8Array; contentType: string }): Promise<StoredBlob>;
  remove(ref: StoredRef): Promise<void>;
  open(input: OpenFileInput): Promise<OpenedObject | null>;
}

interface BlobPutResult {
  url: string;
  pathname: string;
}

export interface BlobGateway {
  put: (
    pathname: string,
    body: Buffer,
    options: { access: BlobAccess; token: string; contentType: string; addRandomSuffix: boolean },
  ) => Promise<BlobPutResult>;
  del: (url: string, options: { token: string }) => Promise<void>;
  get?: (
    url: string,
    options: { access: "private"; token: string },
  ) => Promise<{ statusCode: number; stream: ReadableStream<Uint8Array> | null; blob: { contentType: string | null } } | null>;
}

export interface FileStoreOptions {
  blobToken?: string;
  blobAccess?: BlobAccess;
  r2?: R2Settings | null;
  now?: () => Date;
  uuid?: () => string;
  /** Injected S3 client. Production builds one pointed at the R2 endpoint. */
  s3?: S3Client;
  presignGet?: (client: S3Client, command: GetObjectCommand, expiresIn: number) => Promise<string>;
  blob?: BlobGateway;
}

function logStorageError(label: string, error: unknown): void {
  console.error(label, error instanceof Error ? error.message : error);
}

function isAlreadyGone(error: unknown): boolean {
  const name = error instanceof Error ? error.name : "";
  return name === "NoSuchKey" || name === "NotFound" || name === "BlobNotFoundError";
}

function missed(provider: StoredBlob["provider"]): StoredBlob {
  return { stored: false, url: null, pathname: null, provider };
}

export function createR2Client(settings: R2Settings): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: `https://${settings.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
    },
    // Default checksum headers break R2 presigned URLs. Sign only when required.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

async function defaultPresign(client: S3Client, command: GetObjectCommand, expiresIn: number): Promise<string> {
  return getSignedUrl(client, command, { expiresIn });
}

async function defaultBlobPut(
  pathname: string,
  body: Buffer,
  options: { access: BlobAccess; token: string; contentType: string; addRandomSuffix: boolean },
): Promise<BlobPutResult> {
  const { put } = await import("@vercel/blob");
  const blob = await put(pathname, body, options);
  return { url: blob.url, pathname: blob.pathname };
}

async function defaultBlobDel(url: string, options: { token: string }): Promise<void> {
  const { del } = await import("@vercel/blob");
  await del(url, options);
}

async function defaultBlobGet(url: string, token: string) {
  const { get } = await import("@vercel/blob");
  const result = await get(url, { access: "private", token });
  if (!result || result.statusCode !== 200 || !result.stream) return null;
  return {
    statusCode: 200,
    stream: result.stream,
    blob: { contentType: result.blob.contentType },
  };
}

export function createFileStore(options: FileStoreOptions = {}): FileStore {
  const r2 = options.r2 ?? null;
  const blobToken = options.blobToken?.trim() ?? "";
  const blobAccess = options.blobAccess ?? "public";
  const provider: StoredBlob["provider"] = r2 ? "r2" : blobToken ? "vercel-blob" : "none";
  const now = options.now ?? (() => new Date());
  const uuid = options.uuid ?? (() => crypto.randomUUID());
  const client = r2 ? (options.s3 ?? createR2Client(r2)) : null;
  const presignGet = options.presignGet ?? defaultPresign;
  const publicBaseUrl = r2?.publicBaseUrl ?? "";

  async function removeBlob(url: string): Promise<void> {
    if (!blobToken || !isVercelBlobUrl(url)) return;
    try {
      const del = options.blob?.del ?? defaultBlobDel;
      await del(url, { token: blobToken });
    } catch (error) {
      if (!isAlreadyGone(error)) logStorageError("blob delete failed", error);
    }
  }

  async function removeR2(key: string): Promise<void> {
    if (!client || !r2) return;
    try {
      await client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: key }));
    } catch (error) {
      if (!isAlreadyGone(error)) logStorageError("r2 delete failed", error);
    }
  }

  return {
    provider,
    async save(input) {
      const key = buildObjectKey(input.userId, input.filename, now(), uuid());
      const contentType = input.contentType || "application/octet-stream";
      if (r2 && client) {
        try {
          await client.send(
            new PutObjectCommand({
              Bucket: r2.bucket,
              Key: key,
              Body: input.bytes,
              ContentType: contentType,
            }),
          );
          const url = publicBaseUrl ? joinPublicUrl(publicBaseUrl, key) : `r2://${key}`;
          return { stored: true, url, pathname: key, provider: "r2" };
        } catch (error) {
          logStorageError("r2 upload failed", error);
          return missed("r2");
        }
      }
      if (!blobToken) return missed("none");
      try {
        const put = options.blob?.put ?? defaultBlobPut;
        const blob = await put(key, Buffer.from(input.bytes), {
          access: blobAccess,
          token: blobToken,
          contentType,
          addRandomSuffix: false,
        });
        return { stored: true, url: blob.url, pathname: blob.pathname, provider: "vercel-blob" };
      } catch (error) {
        logStorageError("blob upload failed", error);
        return missed("vercel-blob");
      }
    },
    async remove(ref) {
      const key = objectKeyFromRef(ref);
      if (key && r2) {
        await removeR2(key);
        return;
      }
      if (ref.url) await removeBlob(ref.url);
    },
    async open(input) {
      const key = objectKeyFromRef(input);
      if (key) {
        if (!objectKeyBelongsToUser(key, input.userId)) return null;
        if (r2 && client) {
          if (publicBaseUrl) return { kind: "redirect", url: joinPublicUrl(publicBaseUrl, key) };
          const command = new GetObjectCommand({
            Bucket: r2.bucket,
            Key: key,
            ResponseContentType: input.contentType || undefined,
            ResponseContentDisposition: contentDispositionInline(input.filename || "file"),
          });
          const url = await presignGet(client, command, PRESIGN_TTL_SECONDS);
          return { kind: "redirect", url };
        }
        if (input.url && isTrustedFileUrl(input.url, publicBaseUrl)) return { kind: "redirect", url: input.url };
        return null;
      }
      if (!input.url || !isTrustedFileUrl(input.url, publicBaseUrl) || !legacyBlobOwnedBy({ url: input.url }, input.userId)) {
        return null;
      }
      if (blobAccess === "private" && blobToken && isVercelBlobUrl(input.url)) {
        try {
          const get = options.blob?.get ?? ((url: string) => defaultBlobGet(url, blobToken));
          const result = await get(input.url, { access: "private", token: blobToken });
          if (result && result.statusCode === 200 && result.stream) {
            return {
              kind: "stream",
              stream: result.stream,
              contentType: result.blob.contentType || input.contentType || "application/octet-stream",
              filename: input.filename || "file",
            };
          }
        } catch (error) {
          logStorageError("blob read failed", error);
        }
        return null;
      }
      return { kind: "redirect", url: input.url };
    },
  };
}
