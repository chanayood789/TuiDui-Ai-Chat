import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleImage, handlePostback, handleText } from "@/src/bot/handle";
import { loadConfig, readR2Settings, resolveStorageProvider } from "@/src/config";
import { MemoryRepository } from "@/src/db/memory";
import {
  buildObjectKey,
  contentDispositionInline,
  sanitizeFilename,
  sanitizeUserId,
} from "@/src/files/names";
import { createFileStore, PRESIGN_TTL_SECONDS, type FileStore } from "@/src/files/store";
import { discardAsset, receiveVaultUpload, removeStoredFiles, saveVaultUpload, serveVaultFile } from "@/src/files/vault";
import {
  FILE_EMPTY_ERROR,
  FILE_MISSING_ERROR,
  FILE_SIZE_ERROR,
  FILE_TYPE_ERROR,
  MAX_UPLOAD_BYTES,
  classifyUpload,
  rejectByDeclaredSize,
} from "@/src/files/validate";
import { createTestDeps, plain } from "./helpers";

const NOW = new Date(Date.UTC(2026, 11, 13, 3, 0, 0));
const UUID = "11111111-1111-4111-8111-111111111111";

const R2_ENV = {
  R2_ACCOUNT_ID: "abc123def456",
  R2_ACCESS_KEY_ID: "access-key",
  R2_SECRET_ACCESS_KEY: "secret-key",
  R2_BUCKET_NAME: "tuidui-files",
};

function r2Settings(extra: Record<string, string | undefined> = {}) {
  const settings = readR2Settings({ ...R2_ENV, ...extra });
  if (!settings) throw new Error("expected r2 settings");
  return settings;
}

function jpegBytes(): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
}

function pngBytes(): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
}

function gifBytes(): Uint8Array {
  return new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x00]);
}

function webpBytes(): Uint8Array {
  const bytes = new Uint8Array(12);
  bytes.set([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
  return bytes;
}

function pdfBytes(): Uint8Array {
  return new Uint8Array(Buffer.from("%PDF-1.4\n"));
}

function fileOf(bytes: Uint8Array, name: string, type: string): File {
  const copy = Uint8Array.from(bytes);
  return new File([copy], name, { type });
}

interface SentCommand {
  name: string;
  input: { Bucket?: string; Key?: string; ContentType?: string; Body?: Uint8Array };
}

function mockS3(send: (command: { constructor: { name: string }; input: SentCommand["input"] }) => Promise<unknown>) {
  const sent: SentCommand[] = [];
  const client = {
    async send(command: { constructor: { name: string }; input: SentCommand["input"] }) {
      sent.push({ name: command.constructor.name, input: command.input });
      return send(command);
    },
  } as unknown as S3Client;
  return { client, sent };
}

function storeWith(client: S3Client, extra: { publicBaseUrl?: string; presignGet?: FileStoreOptionsPresign } = {}) {
  return createFileStore({
    r2: r2Settings(extra.publicBaseUrl ? { R2_PUBLIC_BASE_URL: extra.publicBaseUrl } : {}),
    now: () => NOW,
    uuid: () => UUID,
    s3: client,
    presignGet: extra.presignGet,
  });
}

type FileStoreOptionsPresign = (client: S3Client, command: GetObjectCommand, expiresIn: number) => Promise<string>;

describe("storage provider selection", () => {
  it("prefers complete R2 settings, then Vercel Blob, then none", () => {
    expect(resolveStorageProvider({})).toBe("none");
    expect(resolveStorageProvider({ BLOB_READ_WRITE_TOKEN: "  blob  " })).toBe("vercel-blob");
    expect(resolveStorageProvider({ ...R2_ENV, R2_BUCKET_NAME: "" , BLOB_READ_WRITE_TOKEN: "blob" })).toBe("vercel-blob");
    expect(resolveStorageProvider({ ...R2_ENV, R2_SECRET_ACCESS_KEY: "   " })).toBe("none");
    expect(resolveStorageProvider({ ...R2_ENV, BLOB_READ_WRITE_TOKEN: "blob" })).toBe("r2");
    expect(loadConfig({ ...R2_ENV, BLOB_READ_WRITE_TOKEN: "blob" }).storage).toBe("r2");
    expect(loadConfig({ BLOB_READ_WRITE_TOKEN: "blob" }).r2).toBeNull();
    expect(loadConfig({}).storage).toBe("none");
  });

  it("ignores an unsafe account id, bucket, or public base and still keeps a private bucket working", () => {
    expect(readR2Settings({ ...R2_ENV, R2_ACCOUNT_ID: "ab/cd" })).toBeNull();
    expect(readR2Settings({ ...R2_ENV, R2_BUCKET_NAME: "my bucket" })).toBeNull();
    expect(resolveStorageProvider({ ...R2_ENV, R2_ACCOUNT_ID: "../acct", BLOB_READ_WRITE_TOKEN: "blob" })).toBe("vercel-blob");
    const settings = readR2Settings({ ...R2_ENV, R2_PUBLIC_BASE_URL: "javascript:alert(1)" });
    expect(settings?.publicBaseUrl).toBe("");
    expect(readR2Settings({ ...R2_ENV, R2_PUBLIC_BASE_URL: "https://files.example.com/" })?.publicBaseUrl).toBe(
      "https://files.example.com",
    );
    const config = loadConfig({
      R2_ACCOUNT_ID: "  abc123  ",
      R2_ACCESS_KEY_ID: " key ",
      R2_SECRET_ACCESS_KEY: " secret ",
      R2_BUCKET_NAME: " bucket ",
    });
    expect(config.storage).toBe("r2");
    expect(config.r2).toMatchObject({ accountId: "abc123", bucket: "bucket", publicBaseUrl: "" });
  });

  it("builds a none store and a blob store from the same options the app uses", async () => {
    const none = createFileStore();
    expect(none.provider).toBe("none");
    await expect(none.save({ userId: "U1", filename: "a.jpg", bytes: jpegBytes(), contentType: "image/jpeg" })).resolves.toEqual({
      stored: false,
      url: null,
      pathname: null,
      provider: "none",
    });

    const puts: string[] = [];
    const blob = createFileStore({
      blobToken: "blob-token",
      blobAccess: "public",
      now: () => NOW,
      uuid: () => UUID,
      blob: {
        async put(pathname, _body, options) {
          puts.push(`${options.access}:${options.addRandomSuffix}:${pathname}`);
          return { url: `https://abc.public.blob.vercel-storage.com/${pathname}`, pathname };
        },
        async del() {
          throw new Error("should not delete");
        },
      },
    });
    expect(blob.provider).toBe("vercel-blob");
    const saved = await blob.save({ userId: "../U1", filename: "ใบเสร็จ บ้าน.pdf", bytes: pdfBytes(), contentType: "application/pdf" });
    expect(saved.stored).toBe(true);
    expect(saved.url).toContain("https://abc.public.blob.vercel-storage.com/users/U1/2026/12/");
    expect(puts[0]).toContain("public:false:users/U1/2026/12/");
    expect(puts[0]).not.toContain("..");
  });
});

describe("object keys", () => {
  it("scopes keys per user and strips Thai spaces, traversal, and empty names", () => {
    expect(sanitizeUserId("../U1/evil")).toBe("U1evil");
    expect(sanitizeUserId("....")).toBe("user");
    expect(sanitizeFilename("../../ใบเสร็จ บ้าน.pdf")).toBe("ใบเสร็จ_บ้าน.pdf");
    expect(sanitizeFilename("..\\..\\..\\secret.pdf")).toBe("secret.pdf");
    expect(sanitizeFilename("..")).toBe("file");
    expect(sanitizeFilename("   ")).toBe("file");
    const key = buildObjectKey("../U1", "../../ใบเสร็จ บ้าน.pdf", NOW, UUID);
    expect(key).toBe(`users/U1/2026/12/${UUID}-ใบเสร็จ_บ้าน.pdf`);
    expect(key.includes("..")).toBe(false);
    expect(key.split("/").includes("")).toBe(false);
    expect(contentDispositionInline("ใบเสร็จ.pdf")).toContain("inline;");
    expect(contentDispositionInline("ใบเสร็จ.pdf")).toContain("filename*=UTF-8''");
    expect(contentDispositionInline("a\r\nB.pdf")).not.toContain("\n");
  });
});

describe("Cloudflare R2 store", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uploads with the R2 key, content type, and a private r2:// reference", async () => {
    const { client, sent } = mockS3(async () => ({}));
    const store = storeWith(client);
    const saved = await store.save({
      userId: "Uabc",
      filename: "../../ใบเสร็จ บ้าน.jpg",
      bytes: jpegBytes(),
      contentType: "image/jpeg",
    });
    expect(store.provider).toBe("r2");
    expect(saved.stored).toBe(true);
    expect(saved.provider).toBe("r2");
    expect(saved.pathname).toBe(`users/Uabc/2026/12/${UUID}-ใบเสร็จ_บ้าน.jpg`);
    expect(saved.url).toBe(`r2://${saved.pathname}`);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.name).toBe("PutObjectCommand");
    expect(sent[0]?.input.Bucket).toBe("tuidui-files");
    expect(sent[0]?.input.Key).toBe(saved.pathname);
    expect(sent[0]?.input.ContentType).toBe("image/jpeg");
    expect(sent[0]?.input.Body).toEqual(jpegBytes());
  });

  it("stores a public URL when R2_PUBLIC_BASE_URL is set and still presigns only owned keys", async () => {
    const { client, sent } = mockS3(async () => ({}));
    const presignGet = vi.fn(async () => "https://signed.example/should-not-be-used");
    const store = storeWith(client, { publicBaseUrl: "https://files.example.com/", presignGet });
    const saved = await store.save({ userId: "U1", filename: "note.pdf", bytes: pdfBytes(), contentType: "application/pdf" });
    expect(saved.url).toBe(`https://files.example.com/users/U1/2026/12/${UUID}-note.pdf`);
    const opened = await store.open({
      url: saved.url,
      pathname: saved.pathname,
      userId: "U1",
      filename: "note.pdf",
      contentType: "application/pdf",
    });
    expect(opened).toEqual({ kind: "redirect", url: saved.url });
    expect(presignGet).not.toHaveBeenCalled();
    expect(sent[0]?.name).toBe("PutObjectCommand");
  });

  it("presigns a private object for the owner and refuses another user's key", async () => {
    const { client } = mockS3(async () => ({}));
    const presignGet = vi.fn(async (_client: S3Client, command: GetObjectCommand, expiresIn: number) => {
      expect(expiresIn).toBe(PRESIGN_TTL_SECONDS);
      expect(command).toBeInstanceOf(GetObjectCommand);
      expect(command.input.Bucket).toBe("tuidui-files");
      expect(command.input.ResponseContentDisposition).toContain("inline;");
      return `https://signed.example/${command.input.Key}?X-Amz-Expires=${expiresIn}`;
    });
    const store = storeWith(client, { presignGet });
    const key = `users/U1/2026/12/${UUID}-receipt.jpg`;
    const opened = await store.open({ url: `r2://${key}`, pathname: key, userId: "U1", filename: "receipt.jpg", contentType: "image/jpeg" });
    expect(opened?.kind).toBe("redirect");
    if (opened?.kind === "redirect") expect(opened.url).toContain(`X-Amz-Expires=${PRESIGN_TTL_SECONDS}`);
    await expect(store.open({ url: `r2://users/U2/2026/12/${UUID}-receipt.jpg`, userId: "U1" })).resolves.toBeNull();
    expect(presignGet).toHaveBeenCalledTimes(1);
  });

  it("signs a real presigned URL against the R2 endpoint for ten minutes", async () => {
    const store = createFileStore({
      r2: r2Settings(),
      now: () => NOW,
      uuid: () => UUID,
    });
    const key = `users/U1/2026/12/${UUID}-receipt.jpg`;
    const opened = await store.open({ url: `r2://${key}`, userId: "U1", filename: "receipt.jpg", contentType: "image/jpeg" });
    expect(opened?.kind).toBe("redirect");
    if (opened?.kind !== "redirect") return;
    const url = new URL(opened.url);
    expect(url.protocol).toBe("https:");
    expect(url.hostname).toContain("abc123def456.r2.cloudflarestorage.com");
    expect(decodeURIComponent(url.pathname)).toContain(key);
    expect(url.searchParams.get("X-Amz-Expires")).toBe(String(PRESIGN_TTL_SECONDS));
  });

  it("keeps going when the upload fails and when delete hits NoSuchKey or a transient error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const missing = mockS3(async (command) => {
      if (command.constructor.name === "DeleteObjectCommand") {
        const error = new Error("The specified key does not exist.");
        error.name = "NoSuchKey";
        throw error;
      }
      throw new Error("network down");
    });
    const store = storeWith(missing.client);
    await expect(store.save({ userId: "U1", filename: "a.jpg", bytes: jpegBytes(), contentType: "image/jpeg" })).resolves.toMatchObject({
      stored: false,
      url: null,
      provider: "r2",
    });
    await expect(store.remove({ url: "r2://users/U1/2026/12/missing.jpg", pathname: "users/U1/2026/12/missing.jpg" })).resolves.toBeUndefined();
    expect(missing.sent.some((command) => command.name === "DeleteObjectCommand")).toBe(true);
    expect(missing.sent.find((command) => command.name === "DeleteObjectCommand")?.input.Key).toBe("users/U1/2026/12/missing.jpg");

    const transient = mockS3(async () => {
      throw new Error("timeout");
    });
    await expect(
      storeWith(transient.client).remove({ pathname: "users/U1/2026/12/file.jpg" }),
    ).resolves.toBeUndefined();
    expect(transient.sent[0]?.name).toBe("DeleteObjectCommand");
  });

  it("still deletes a legacy Vercel Blob when R2 is the active provider", async () => {
    const deleted: string[] = [];
    const { client } = mockS3(async () => ({}));
    const store = createFileStore({
      r2: r2Settings(),
      blobToken: "blob-token",
      s3: client,
      blob: {
        async put() {
          return { url: "https://unused.public.blob.vercel-storage.com/x", pathname: "x" };
        },
        async del(url) {
          deleted.push(url);
        },
      },
    });
    const legacy = "https://abc.public.blob.vercel-storage.com/tuidui/U1/old.jpg";
    const newer = "https://abc.public.blob.vercel-storage.com/users/U1/2026/12/file.jpg";
    await store.remove({ url: legacy, pathname: "tuidui/U1/old.jpg" });
    await store.remove({ url: newer, pathname: "users/U1/2026/12/file.jpg" });
    expect(deleted).toEqual([legacy, newer]);
  });
});

describe("upload validation", () => {
  it("accepts jpeg, png, gif, webp, and pdf, including an empty declared type", () => {
    expect(classifyUpload(jpegBytes(), "image/jpeg")).toEqual({ ok: true, contentType: "image/jpeg" });
    expect(classifyUpload(pngBytes(), "image/png")).toEqual({ ok: true, contentType: "image/png" });
    expect(classifyUpload(gifBytes(), "image/gif")).toEqual({ ok: true, contentType: "image/gif" });
    expect(classifyUpload(webpBytes(), "image/webp")).toEqual({ ok: true, contentType: "image/webp" });
    expect(classifyUpload(pdfBytes(), "")).toEqual({ ok: true, contentType: "application/pdf" });
    expect(classifyUpload(jpegBytes(), "image/jpeg; charset=binary")).toEqual({ ok: true, contentType: "image/jpeg" });
  });

  it("rejects executables, html, svg, and a type that does not match the bytes", () => {
    const exe = classifyUpload(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), "application/octet-stream");
    const html = classifyUpload(new Uint8Array(Buffer.from("<html><script>bad</script></html>")), "text/html");
    const svg = classifyUpload(new Uint8Array(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), "image/svg+xml");
    const mismatch = classifyUpload(jpegBytes(), "application/pdf");
    for (const result of [exe, html, svg, mismatch]) {
      expect(result).toEqual({ ok: false, status: 400, error: FILE_TYPE_ERROR });
    }
    expect(classifyUpload(new Uint8Array(), "application/pdf")).toEqual({ ok: false, status: 400, error: FILE_EMPTY_ERROR });
  });

  it("returns 413 for an allowed file over 15 MB and 400 when the declared type is already forbidden", () => {
    expect(rejectByDeclaredSize(MAX_UPLOAD_BYTES, "application/pdf")).toBeNull();
    expect(rejectByDeclaredSize(MAX_UPLOAD_BYTES + 1, "application/pdf")).toEqual({ status: 413, error: FILE_SIZE_ERROR });
    expect(rejectByDeclaredSize(MAX_UPLOAD_BYTES + 1, "text/html")).toEqual({ status: 400, error: FILE_TYPE_ERROR });
    expect(rejectByDeclaredSize(MAX_UPLOAD_BYTES + 1, "application/x-msdownload")).toEqual({ status: 400, error: FILE_TYPE_ERROR });
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    big.set(pdfBytes());
    expect(classifyUpload(big, "application/pdf")).toEqual({ ok: false, status: 413, error: FILE_SIZE_ERROR });
  });
});

describe("vault upload and file access", () => {
  function recordingStore() {
    const saved: Array<{ userId: string; filename: string; contentType: string }> = [];
    const removed: Array<{ url?: string | null; pathname?: string | null }> = [];
    let failRemove = false;
    const store: FileStore = {
      provider: "r2",
      async save(input) {
        saved.push({ userId: input.userId, filename: input.filename, contentType: input.contentType });
        const key = `users/${input.userId}/2026/12/fixed-${input.filename}`;
        return { stored: true, url: `r2://${key}`, pathname: key, provider: "r2" };
      },
      async remove(ref) {
        if (failRemove) throw new Error("NoSuchKey");
        removed.push(ref);
      },
      async open(input) {
        if (!input.pathname?.startsWith(`users/${input.userId}/`)) return null;
        if (input.url?.startsWith("https://abc.public.blob.vercel-storage.com/")) {
          return { kind: "redirect", url: input.url };
        }
        return { kind: "redirect", url: `https://signed.example/${input.pathname}?X-Amz-Expires=${PRESIGN_TTL_SECONDS}` };
      },
    };
    return { store, saved, removed, setFailRemove(next: boolean) { failRemove = next; } };
  }

  it("saves an image or PDF from multipart form data and rejects bad uploads", async () => {
    const repo = new MemoryRepository();
    const files = recordingStore();
    const good = new FormData();
    good.set("file", fileOf(jpegBytes(), "../../ใบเสร็จ บ้าน.jpg", "image/jpeg"));
    good.set("title", "ค่าไฟเมษา");
    good.set("note", "จ่ายแล้ว");
    const created = await receiveVaultUpload(new Request("http://localhost/api/app/vault/upload", { method: "POST", body: good }), {
      repo,
      files: files.store,
      userId: "U1",
    });
    expect(created.status).toBe(200);
    const body = (await created.json()) as { ok: boolean; id: string; stored: boolean };
    expect(body.stored).toBe(true);
    expect(files.saved[0]).toEqual({ userId: "U1", filename: "ใบเสร็จ_บ้าน.jpg", contentType: "image/jpeg" });
    const asset = await repo.getAsset("U1", body.id);
    expect(asset?.kind).toBe("image");
    expect(asset?.title).toBe("ค่าไฟเมษา");
    expect(asset?.summary).toBe("จ่ายแล้ว");
    expect(asset?.blobUrl).toBe("r2://users/U1/2026/12/fixed-ใบเสร็จ_บ้าน.jpg");

    const pdf = await saveVaultUpload({
      repo,
      files: files.store,
      userId: "U1",
      filename: "lease.pdf",
      bytes: pdfBytes(),
      declaredType: "application/pdf",
      title: "สัญญา",
    });
    expect(pdf.ok).toBe(true);
    if (pdf.ok) expect((await repo.getAsset("U1", pdf.id))?.kind).toBe("file");

    const cases: Array<{ file?: File; status: number; error: string }> = [
      { file: fileOf(new Uint8Array([0x4d, 0x5a, 0x00, 0x00]), "run.exe", "application/octet-stream"), status: 400, error: FILE_TYPE_ERROR },
      { file: fileOf(new Uint8Array(Buffer.from("<html></html>")), "page.html", "text/html"), status: 400, error: FILE_TYPE_ERROR },
      { file: fileOf(new Uint8Array(Buffer.from("<svg></svg>")), "pic.svg", "image/svg+xml"), status: 400, error: FILE_TYPE_ERROR },
      { file: fileOf(new Uint8Array(), "empty.pdf", "application/pdf"), status: 400, error: FILE_EMPTY_ERROR },
    ];
    for (const item of cases) {
      const form = new FormData();
      if (item.file) form.set("file", item.file);
      const response = await receiveVaultUpload(new Request("http://localhost/api/app/vault/upload", { method: "POST", body: form }), {
        repo,
        files: files.store,
        userId: "U1",
      });
      expect(response.status).toBe(item.status);
      expect(await response.json()).toEqual({ ok: false, error: item.error });
    }

    const missing = await receiveVaultUpload(new Request("http://localhost/api/app/vault/upload", { method: "POST", body: new FormData() }), {
      repo,
      files: files.store,
      userId: "U1",
    });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ ok: false, error: FILE_MISSING_ERROR });

    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    big.set(pdfBytes());
    const form = new FormData();
    form.set("file", new File([big], "big.pdf", { type: "application/pdf" }));
    const oversized = await receiveVaultUpload(new Request("http://localhost/api/app/vault/upload", { method: "POST", body: form }), {
      repo,
      files: files.store,
      userId: "U1",
    });
    expect(oversized.status).toBe(413);
    expect(await oversized.json()).toEqual({ ok: false, error: FILE_SIZE_ERROR });
  });

  it("lets the owner open a private file and hides other people's files", async () => {
    const repo = new MemoryRepository();
    const files = recordingStore();
    const asset = await repo.addAsset({
      lineUserId: "UserA",
      kind: "image",
      filename: "receipt.jpg",
      mimeType: "image/jpeg",
      blobUrl: "r2://users/UserA/2026/12/fixed-receipt.jpg",
      blobPathname: "users/UserA/2026/12/fixed-receipt.jpg",
    });
    await repo.addAsset({
      lineUserId: "UserB",
      kind: "file",
      filename: "secret.pdf",
      mimeType: "application/pdf",
      blobUrl: "r2://users/UserB/2026/12/fixed-secret.pdf",
      blobPathname: "users/UserB/2026/12/fixed-secret.pdf",
    });

    const own = await serveVaultFile({ repo, files: files.store, userId: "UserA", assetId: asset.id });
    expect(own.status).toBe(302);
    expect(own.headers.get("Location")).toContain("users/UserA/2026/12/fixed-receipt.jpg");
    expect(own.headers.get("Cache-Control")).toContain("private");
    expect(own.headers.get("Referrer-Policy")).toBe("no-referrer");

    const stolen = await serveVaultFile({ repo, files: files.store, userId: "UserA", assetId: (await repo.listAssets("UserB"))[0]!.id });
    expect(stolen.status).toBe(404);

    const poisoned = await repo.addAsset({
      lineUserId: "UserA",
      kind: "image",
      filename: "evil.jpg",
      mimeType: "image/jpeg",
      blobUrl: "r2://users/UserB/2026/12/fixed-secret.jpg",
      blobPathname: "users/UserB/2026/12/fixed-secret.jpg",
    });
    expect((await serveVaultFile({ repo, files: files.store, userId: "UserA", assetId: poisoned.id })).status).toBe(404);

    const legacyStore = createFileStore({
      blobToken: "blob-token",
      blobAccess: "public",
      blob: {
        async put() {
          return { url: "https://unused.public.blob.vercel-storage.com/x", pathname: "x" };
        },
        async del() {},
      },
    });
    const legacy = await repo.addAsset({
      lineUserId: "UserA",
      kind: "image",
      filename: "old.jpg",
      mimeType: "image/jpeg",
      blobUrl: "https://abc.public.blob.vercel-storage.com/tuidui/UserA/old.jpg",
      blobPathname: "tuidui/UserA/old.jpg",
    });
    const legacyResponse = await serveVaultFile({ repo, files: legacyStore, userId: "UserA", assetId: legacy.id });
    expect(legacyResponse.status).toBe(302);
    expect(legacyResponse.headers.get("Location")).toBe("https://abc.public.blob.vercel-storage.com/tuidui/UserA/old.jpg");

    const foreignLegacy = await repo.addAsset({
      lineUserId: "UserA",
      kind: "image",
      blobUrl: "https://abc.public.blob.vercel-storage.com/tuidui/UserB/secret.jpg",
      blobPathname: "tuidui/UserA/old.jpg",
    });
    expect((await serveVaultFile({ repo, files: legacyStore, userId: "UserA", assetId: foreignLegacy.id })).status).toBe(404);

    const phish = await repo.addAsset({
      lineUserId: "UserA",
      kind: "image",
      blobUrl: "https://evil.example/tuidui/UserA/phish.jpg",
      blobPathname: "tuidui/UserA/phish.jpg",
    });
    expect((await serveVaultFile({ repo, files: legacyStore, userId: "UserA", assetId: phish.id })).status).toBe(404);
  });

  it("streams a private Vercel Blob with an inline content disposition", async () => {
    const repo = new MemoryRepository();
    const bytes = jpegBytes();
    const store = createFileStore({
      blobToken: "blob-token",
      blobAccess: "private",
      blob: {
        async put() {
          return { url: "https://unused.public.blob.vercel-storage.com/x", pathname: "x" };
        },
        async del() {},
        async get(url) {
          expect(url).toContain("/tuidui/U1/pic.jpg");
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes);
              controller.close();
            },
          });
          return { statusCode: 200, stream, blob: { contentType: "image/jpeg" } };
        },
      },
    });
    const asset = await repo.addAsset({
      lineUserId: "U1",
      kind: "image",
      filename: "รูปใบเสร็จ.jpg",
      mimeType: "image/jpeg",
      blobUrl: "https://abc.public.blob.vercel-storage.com/tuidui/U1/pic.jpg",
      blobPathname: "tuidui/U1/pic.jpg",
    });
    const response = await serveVaultFile({ repo, files: store, userId: "U1", assetId: asset.id });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/jpeg");
    expect(response.headers.get("Content-Disposition")).toContain("inline;");
    expect(response.headers.get("Content-Disposition")).toContain("filename*=UTF-8''");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it("deletes the stored object after the database row and still succeeds when object delete throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const repo = new MemoryRepository();
    const files = recordingStore();
    const asset = await repo.addAsset({
      lineUserId: "U1",
      kind: "image",
      blobUrl: "r2://users/U1/2026/12/fixed-a.jpg",
      blobPathname: "users/U1/2026/12/fixed-a.jpg",
    });
    expect(await discardAsset(repo, files.store, "U1", asset.id)).toBe(true);
    expect(await repo.getAsset("U1", asset.id)).toBeNull();
    expect(files.removed).toEqual([{ url: asset.blobUrl, pathname: asset.blobPathname }]);

    const again = await repo.addAsset({
      lineUserId: "U1",
      kind: "file",
      blobUrl: "r2://users/U1/2026/12/fixed-b.pdf",
      blobPathname: "users/U1/2026/12/fixed-b.pdf",
    });
    files.setFailRemove(true);
    expect(await discardAsset(repo, files.store, "U1", again.id)).toBe(true);
    expect(await repo.getAsset("U1", again.id)).toBeNull();
    await expect(removeStoredFiles(files.store, [{ url: "r2://users/U1/2026/12/fixed-c.jpg" }])).resolves.toBeUndefined();
  });
});

describe("LINE uploads use the same store", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stages a private R2 image, reads it back on save, and cleans it up on wipe", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ctx = createTestDeps();
    const removed: string[] = [];
    const staged = jpegBytes();
    ctx.deps.files = {
      provider: "r2",
      async save(input) {
        const key = `users/${input.userId}/2026/12/${input.filename}`;
        return { stored: true, url: `r2://${key}`, pathname: key, provider: "r2" };
      },
      async remove(ref) {
        if (ref.url?.includes("blow-up")) throw new Error("NoSuchKey");
        removed.push(ref.url ?? "");
      },
      async open(input) {
        if (!input.url?.startsWith("r2://users/U1/")) return null;
        return {
          kind: "stream",
          stream: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(staged);
              controller.close();
            },
          }),
          contentType: "image/jpeg",
          filename: "image-img1.jpg",
        };
      },
    };
    ctx.line.getMessageContent = async () => {
      throw new Error("expired");
    };
    ctx.enableAi();
    let seen = 0;
    ctx.deps.ai.describeImage = async (input) => {
      seen = input.bytes.byteLength;
      return "สรุปรูป: ใบเสร็จค่าไฟ";
    };
    const asked = await handleImage("U1", { messageId: "img1", bytes: staged, contentType: "image/jpeg" }, ctx.deps);
    expect(plain(asked)).toContain("เก็บไว้ในคลัง");
    expect(plain(asked)).not.toContain("r2://");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect((await ctx.repo.getPendingImage("U1"))?.blobUrl).toBe("r2://users/U1/2026/12/image-img1.jpg");

    const saved = await handlePostback("U1", "action=img_save&mid=img1", ctx.deps);
    expect(plain(saved)).toContain("เข้าคลังแล้ว");
    expect(plain(saved)).toContain("เปิดดูไฟล์ได้ในแอปค่ะ");
    expect(plain(saved)).not.toContain("r2://");
    expect(seen).toBe(staged.byteLength);
    expect((await ctx.repo.listAssets("U1"))[0]?.blobUrl).toBe("r2://users/U1/2026/12/image-img1.jpg");

    await ctx.repo.addAsset({
      lineUserId: "U1",
      kind: "file",
      blobUrl: "r2://users/U1/2026/12/blow-up.pdf",
      blobPathname: "users/U1/2026/12/blow-up.pdf",
    });
    await handleText("U1", "ลบข้อมูลทั้งหมด", ctx.deps);
    const wiped = await handleText("U1", "ยืนยัน", ctx.deps);
    expect(plain(wiped)).toContain("ลบข้อมูลทั้งหมดแล้ว");
    expect(await ctx.repo.listAssets("U1")).toHaveLength(0);
    expect(removed).toContain("r2://users/U1/2026/12/image-img1.jpg");
  });
});
