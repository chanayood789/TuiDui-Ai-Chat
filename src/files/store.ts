import type { BlobAccess } from "@/src/config";

export interface StoredBlob {
  stored: boolean;
  url: string | null;
  pathname: string | null;
}

export interface FileStore {
  save(input: { userId: string; filename: string; bytes: Uint8Array; contentType: string }): Promise<StoredBlob>;
}

function safeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+/, "").slice(0, 80);
  return cleaned || "file";
}

export function createFileStore(token: string, access: BlobAccess = "public"): FileStore {
  if (!token) {
    return {
      async save() {
        return { stored: false, url: null, pathname: null };
      },
    };
  }
  return {
    async save(input) {
      try {
        const { put } = await import("@vercel/blob");
        const pathname = `tuidui/${input.userId}/${crypto.randomUUID()}-${safeName(input.filename)}`;
        const blob = await put(pathname, Buffer.from(input.bytes), {
          access,
          token,
          contentType: input.contentType || "application/octet-stream",
          addRandomSuffix: true,
        });
        return { stored: true, url: blob.url, pathname: blob.pathname };
      } catch (error) {
        console.error("blob upload failed", error instanceof Error ? error.message : error);
        return { stored: false, url: null, pathname: null };
      }
    },
  };
}
