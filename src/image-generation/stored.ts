import type { FileStore } from "@/src/files/store";

export interface StoredGeneratedImage {
  url: string;
  pathname: string | null;
  bytes: Uint8Array;
  mimeType: string;
}

/** Builds LINE image messages for a stored generated/edited image, or null to fall back to the link card. */
export type LineImageReplyBuilder = (
  files: FileStore,
  userId: string,
  image: StoredGeneratedImage,
) => Promise<{ originalContentUrl: string; previewImageUrl: string } | null>;
