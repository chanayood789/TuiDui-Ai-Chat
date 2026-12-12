import { strFromU8, unzipSync } from "fflate";

const TEXT_EXTENSIONS = /\.(txt|md|csv|json|log)$/i;

export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  const result = await extractText(pdf, { mergePages: true });
  const text = result.text as string | string[];
  return Array.isArray(text) ? text.join("\n") : text;
}

export function extractDocxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes);
  const xml = files["word/document.xml"];
  if (!xml) return "";
  return strFromU8(xml)
    .replace(/<w:p[^>]*>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export type DocumentKind = "text" | "pdf" | "docx" | "binary";

export async function readDocument(filename: string, bytes: Uint8Array, mime: string): Promise<{ kind: DocumentKind; text: string }> {
  const name = filename.toLowerCase();
  if (mime.startsWith("text/") || TEXT_EXTENSIONS.test(name)) {
    return { kind: "text", text: new TextDecoder().decode(bytes).replaceAll("\u0000", "").slice(0, 20_000) };
  }
  if (mime.includes("pdf") || name.endsWith(".pdf")) {
    try {
      const text = (await extractPdfText(bytes)).replaceAll("\u0000", "");
      return { kind: "pdf", text: text.slice(0, 20_000) };
    } catch {
      return { kind: "pdf", text: "" };
    }
  }
  if (name.endsWith(".docx") || mime.includes("wordprocessingml")) {
    try {
      return { kind: "docx", text: extractDocxText(bytes).slice(0, 20_000) };
    } catch {
      return { kind: "docx", text: "" };
    }
  }
  return { kind: "binary", text: "" };
}
