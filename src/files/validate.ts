export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export const FILE_TYPE_ERROR = "รองรับเฉพาะรูปภาพ JPEG, PNG, WebP, GIF และไฟล์ PDF ค่ะ";
export const FILE_SIZE_ERROR = "ไฟล์ใหญ่เกิน 15 MB ค่ะ";
export const FILE_MISSING_ERROR = "ยังไม่ได้เลือกไฟล์ค่ะ";
export const FILE_EMPTY_ERROR = "ไฟล์ว่างเปล่าค่ะ";

export const ALLOWED_UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"] as const;
export type AllowedUploadType = (typeof ALLOWED_UPLOAD_TYPES)[number];

const ALLOWED = new Set<string>(ALLOWED_UPLOAD_TYPES);

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) return false;
  }
  return true;
}

export function sniffUploadType(bytes: Uint8Array): AllowedUploadType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  return null;
}

export function declaredUploadType(value: string): string {
  return value.toLowerCase().split(";")[0]?.trim() ?? "";
}

export function classifyUpload(
  bytes: Uint8Array,
  declaredType: string,
): { ok: true; contentType: AllowedUploadType } | { ok: false; status: 400 | 413; error: string } {
  if (bytes.byteLength === 0) return { ok: false, status: 400, error: FILE_EMPTY_ERROR };
  const sniffed = sniffUploadType(bytes);
  const declared = declaredUploadType(declaredType);
  if (!sniffed || (declared && declared !== "application/octet-stream" && declared !== sniffed)) {
    return { ok: false, status: 400, error: FILE_TYPE_ERROR };
  }
  if (bytes.byteLength > MAX_UPLOAD_BYTES) return { ok: false, status: 413, error: FILE_SIZE_ERROR };
  return { ok: true, contentType: sniffed };
}

/** Reject a too-large upload before the body is buffered. Disallowed types stay 400. */
export function rejectByDeclaredSize(size: number, declaredType: string): { status: 400 | 413; error: string } | null {
  if (size <= MAX_UPLOAD_BYTES) return null;
  const declared = declaredUploadType(declaredType);
  if (declared && declared !== "application/octet-stream" && !ALLOWED.has(declared)) {
    return { status: 400, error: FILE_TYPE_ERROR };
  }
  return { status: 413, error: FILE_SIZE_ERROR };
}
