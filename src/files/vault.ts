import type { Repository } from "@/src/db/repository";
import { readDocument } from "@/src/files/extract";
import { contentDispositionInline, sanitizeFilename, type StoredRef } from "@/src/files/names";
import type { FileStore } from "@/src/files/store";
import {
  classifyUpload,
  FILE_EMPTY_ERROR,
  FILE_MISSING_ERROR,
  rejectByDeclaredSize,
} from "@/src/files/validate";

export async function removeStoredFiles(files: Pick<FileStore, "remove">, refs: StoredRef[]): Promise<void> {
  for (const ref of refs) {
    if (!ref.url && !ref.pathname) continue;
    try {
      await files.remove(ref);
    } catch (error) {
      console.error("storage delete failed", error instanceof Error ? error.message : error);
    }
  }
}

export async function discardAsset(
  repo: Repository,
  files: Pick<FileStore, "remove">,
  userId: string,
  assetId: string,
): Promise<boolean> {
  const asset = await repo.getAsset(userId, assetId);
  if (!asset) return false;
  const deleted = await repo.deleteAsset(userId, assetId);
  if (!deleted) return false;
  await removeStoredFiles(files, [{ url: asset.blobUrl, pathname: asset.blobPathname }]);
  return true;
}

function jsonError(error: string, status: number): Response {
  return Response.json({ ok: false, error }, { status });
}

export async function saveVaultUpload(input: {
  repo: Repository;
  files: FileStore;
  userId: string;
  filename: string;
  bytes: Uint8Array;
  declaredType: string;
  title?: string | null;
  note?: string | null;
}): Promise<{ ok: true; id: string; stored: boolean } | { ok: false; status: 400 | 413; error: string }> {
  const classified = classifyUpload(input.bytes, input.declaredType);
  if (!classified.ok) return classified;
  const filename = sanitizeFilename(input.filename);
  const stored = await input.files.save({
    userId: input.userId,
    filename,
    bytes: input.bytes,
    contentType: classified.contentType,
  });
  const read =
    classified.contentType === "application/pdf"
      ? await readDocument(filename, input.bytes, classified.contentType)
      : { text: "" };
  const note = input.note?.trim().slice(0, 2000) ?? "";
  const title = input.title?.trim().slice(0, 80) || filename;
  const asset = await input.repo.addAsset({
    lineUserId: input.userId,
    kind: classified.contentType === "application/pdf" ? "file" : "image",
    title,
    filename,
    mimeType: classified.contentType,
    summary: note || (read.text ? read.text.slice(0, 500) : "อัปโหลดจากแอปแล้วค่ะ"),
    extractedText: read.text || note || null,
    blobUrl: stored.url,
    blobPathname: stored.pathname,
  });
  return { ok: true, id: asset.id, stored: stored.stored };
}

export async function receiveVaultUpload(
  request: Request,
  ctx: { repo: Repository; files: FileStore; userId: string },
): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError(FILE_MISSING_ERROR, 400);
  }
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError(FILE_MISSING_ERROR, 400);
  if (file.size === 0) return jsonError(FILE_EMPTY_ERROR, 400);
  const oversized = rejectByDeclaredSize(file.size, file.type);
  if (oversized) return jsonError(oversized.error, oversized.status);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const title = form.get("title");
  const note = form.get("note");
  const saved = await saveVaultUpload({
    ...ctx,
    filename: file.name || "file",
    bytes,
    declaredType: file.type,
    title: typeof title === "string" ? title : null,
    note: typeof note === "string" ? note : null,
  });
  if (!saved.ok) return jsonError(saved.error, saved.status);
  return Response.json({ ok: true, id: saved.id, stored: saved.stored });
}

export async function serveVaultFile(ctx: {
  repo: Repository;
  files: FileStore;
  userId: string;
  assetId: string;
}): Promise<Response> {
  const asset = await ctx.repo.getAsset(ctx.userId, ctx.assetId);
  if (!asset || (!asset.blobUrl && !asset.blobPathname)) {
    return jsonError("ไม่เจอไฟล์นี้ค่ะ", 404);
  }
  let opened: Awaited<ReturnType<FileStore["open"]>>;
  try {
    opened = await ctx.files.open({
      url: asset.blobUrl,
      pathname: asset.blobPathname,
      userId: ctx.userId,
      filename: asset.filename,
      contentType: asset.mimeType,
    });
  } catch (error) {
    console.error("open file failed", error instanceof Error ? error.message : error);
    return jsonError("เปิดไฟล์ไม่สำเร็จค่ะ", 502);
  }
  if (!opened) return jsonError("ไม่เจอไฟล์นี้ค่ะ", 404);
  if (opened.kind === "redirect") {
    let location: URL;
    try {
      location = new URL(opened.url);
    } catch {
      return jsonError("ไม่เจอไฟล์นี้ค่ะ", 404);
    }
    if (location.protocol !== "https:" && location.protocol !== "http:") return jsonError("ไม่เจอไฟล์นี้ค่ะ", 404);
    return new Response(null, {
      status: 302,
      headers: {
        Location: opened.url,
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  }
  return new Response(opened.stream, {
    status: 200,
    headers: {
      "Content-Type": opened.contentType || "application/octet-stream",
      "Content-Disposition": contentDispositionInline(opened.filename),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
