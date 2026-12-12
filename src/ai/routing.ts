import { dedupeModels, type AppConfig } from "@/src/config";
import type { AiMode } from "@/src/db/types";

export interface RouteInput {
  text: string;
  aiMode: AiMode;
  fastModel: string;
  smartModel: string;
}

export interface RouteDecision {
  model: string;
  explicit: "pro" | "fast" | null;
  cleanedText: string;
  complex: boolean;
  reason: "explicit-pro" | "explicit-fast" | "preference-deep" | "preference-fast" | "auto-complex" | "auto-casual";
}

export interface WebSource {
  title: string;
  url: string;
}

const PRO_PREFIX = /^(?:\/pro|\/deep|\/hydrogen|คิดลึก\s*[:：])\s*/i;
const FAST_PREFIX = /^\/fast\s*/i;

const COMPLEX_PATTERN =
  /(คิดลึก|วิเคราะห์|ละเอียด|เปรียบเทียบ|\/pro\b|\/deep\b|\/hydrogen\b|โค้ด|โปรแกรม|บั๊ก|ดีบัก|debug|typescript|python|\bfunction\b|stack trace|exception|คำนวณ|ดอกเบี้ย|ภาษี|งบประมาณ|เปอร์เซ็นต์|สมการ|ผ่อน|กำไร|ขาดทุน|ข้อดี|ข้อเสีย|\bpros\b|\bcons\b|\bvs\b|ต่างกันอย่างไร|สัญญา|กฎหมาย|ข้อบังคับ|แพทย์|การรักษา|วินิจฉัย|กลยุทธ์|วางแผน|แผนธุรกิจ|strategy|roadmap)/i;

const EXPLICIT_SEARCH = /(ค้นหา|หาข้อมูล|เช็กเน็ต|เช็คเน็ต|\/search)/i;
const LIVE_INFO_PATTERN =
  /(ข่าว|ราคาทอง|ราคาหุ้น|หุ้น|คริปโต|บิทคอยน์|bitcoin|crypto|อัตราแลกเปลี่ยน|exchange rate|อากาศ|ฝน|พยากรณ์|ผลบอล|สกอร์|ล่าสุด|เรียลไทม์|real-?time|ปี\s*2026|\b2026\b|เปิดกี่โมง|เปิดทำการ|ที่ไหน|ร้าน|ราคา)/i;

export function parseModeOverride(text: string): { explicit: "pro" | "fast" | null; cleaned: string } {
  const trimmed = text.trim();
  const pro = PRO_PREFIX.exec(trimmed);
  if (pro && pro.index === 0) {
    return { explicit: "pro", cleaned: trimmed.slice(pro[0].length).trim() };
  }
  const fast = FAST_PREFIX.exec(trimmed);
  if (fast && fast.index === 0) {
    return { explicit: "fast", cleaned: trimmed.slice(fast[0].length).trim() };
  }
  return { explicit: null, cleaned: trimmed };
}

export function isComplexQuery(text: string): boolean {
  const value = text.trim();
  if (!value) return false;
  if (COMPLEX_PATTERN.test(value)) return true;
  const questions = value.match(/[?？]/g)?.length ?? 0;
  if (questions >= 2) return true;
  if (/(?:^|\n)\s*(?:\d+[.)]|[-•])\s+\S+/m.test(value) && value.length > 80) return true;
  if (value.length >= 280 && /และ|แล้วก็|อีกทั้ง|นอกจากนี้/.test(value)) return true;
  return false;
}

export function routeChat(input: RouteInput): RouteDecision {
  const parsed = parseModeOverride(input.text);
  const complex = isComplexQuery(parsed.cleaned || input.text);
  if (parsed.explicit === "pro") {
    return {
      model: input.smartModel,
      explicit: "pro",
      cleanedText: parsed.cleaned,
      complex,
      reason: "explicit-pro",
    };
  }
  if (parsed.explicit === "fast") {
    return {
      model: input.fastModel,
      explicit: "fast",
      cleanedText: parsed.cleaned,
      complex,
      reason: "explicit-fast",
    };
  }
  if (input.aiMode === "deep") {
    return {
      model: input.smartModel,
      explicit: null,
      cleanedText: parsed.cleaned,
      complex,
      reason: "preference-deep",
    };
  }
  if (input.aiMode === "fast") {
    return {
      model: input.fastModel,
      explicit: null,
      cleanedText: parsed.cleaned,
      complex,
      reason: "preference-fast",
    };
  }
  if (complex) {
    return {
      model: input.smartModel,
      explicit: null,
      cleanedText: parsed.cleaned,
      complex,
      reason: "auto-complex",
    };
  }
  return {
    model: input.fastModel,
    explicit: null,
    cleanedText: parsed.cleaned,
    complex,
    reason: "auto-casual",
  };
}

/**
 * When the selected model is the deep model, failures fall through
 * gemini-3.5-flash-lite, then the fast model, then AI_FALLBACK_MODELS.
 * Otherwise the fast model is tried first, then AI_FALLBACK_MODELS.
 */
export function modelFallbackChain(input: {
  selected: string;
  fastModel: string;
  smartModel: string;
  fallbackModels: string[];
}): string[] {
  if (input.selected === input.smartModel) {
    return dedupeModels([input.smartModel, "gemini-3.5-flash-lite", input.fastModel, ...input.fallbackModels]);
  }
  return dedupeModels([input.selected, input.fastModel, ...input.fallbackModels]);
}

export function chainForConfig(config: Pick<AppConfig, "aiModel" | "aiSmartModel" | "aiFallbackModels">, selected: string): string[] {
  return modelFallbackChain({
    selected,
    fastModel: config.aiModel,
    smartModel: config.aiSmartModel,
    fallbackModels: config.aiFallbackModels,
  });
}

export function wantsLiveInfo(text: string): boolean {
  return LIVE_INFO_PATTERN.test(text);
}

export function wantsWebSearch(text: string): boolean {
  return EXPLICIT_SEARCH.test(text) || wantsLiveInfo(text);
}

export function shouldGroundSearch(text: string, enabled: boolean): boolean {
  return enabled && wantsWebSearch(text);
}

export const GEMINI_KEY_COOLDOWN_MS = 60_000;

export function isRetryableFailure(status: number, body: string): boolean {
  if (status === 401 || status === 403 || status === 404 || status === 429 || status === 503 || status === 504) return true;
  const upper = body.toUpperCase();
  return (
    upper.includes("RESOURCE_EXHAUSTED") ||
    upper.includes("UNAVAILABLE") ||
    upper.includes("NOT_FOUND") ||
    upper.includes("PERMISSION_DENIED") ||
    upper.includes("UNAUTHENTICATED")
  );
}

/** Quota or auth rejection. Try another Gemini key before giving up on this model. */
export function isKeyFailoverFailure(status: number, body: string): boolean {
  if (status === 401 || status === 403 || status === 429) return true;
  const upper = body.toUpperCase();
  return upper.includes("RESOURCE_EXHAUSTED") || upper.includes("UNAUTHENTICATED");
}

/** Rate limit / quota. These keys should cool down so the next request skips them. */
export function isQuotaExhausted(status: number, body: string): boolean {
  if (status === 429) return true;
  return body.toUpperCase().includes("RESOURCE_EXHAUSTED");
}

/**
 * Skip keys that recently hit quota. If every key is cooling down, try them
 * all in order so a warm instance never refuses the request for that reason.
 */
export function geminiKeyAttemptOrder(count: number, isCooling: (index: number) => boolean): number[] {
  const ready: number[] = [];
  const cooling: number[] = [];
  for (let index = 0; index < count; index += 1) {
    if (isCooling(index)) cooling.push(index);
    else ready.push(index);
  }
  return ready.length > 0 ? ready : cooling;
}

export function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String(error.name) : "";
  const message = "message" in error ? String(error.message) : "";
  return name === "TimeoutError" || name === "AbortError" || /timeout|aborted|timed out/i.test(message);
}

export function isSearchToolRejection(status: number, body: string): boolean {
  if (status !== 400) return false;
  return /google_search|google_search_retrieval|unknown field|invalid argument|not supported|\btools?\b/i.test(body);
}

export function isHydrogenModel(model: string, smartModel: string): boolean {
  return model === smartModel || model === "gemini-4-hydrogen";
}

export function outputTokenCap(model: string, configured: number, smartModel: string): number {
  if (isHydrogenModel(model, smartModel)) return 2048;
  return configured;
}

export function extractGroundingSources(payload: unknown, limit = 3): WebSource[] {
  if (!payload || typeof payload !== "object") return [];
  const candidates = (payload as { candidates?: unknown[] }).candidates;
  const first = candidates?.[0];
  if (!first || typeof first !== "object") return [];
  const chunks = (first as { groundingMetadata?: { groundingChunks?: unknown[] } }).groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const sources: WebSource[] = [];
  for (const chunk of chunks) {
    if (!chunk || typeof chunk !== "object") continue;
    const web = (chunk as { web?: { uri?: unknown; title?: unknown } }).web;
    const url = typeof web?.uri === "string" ? web.uri.trim() : "";
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = typeof web?.title === "string" && web.title.trim() ? web.title.trim() : url;
    sources.push({ title, url });
    if (sources.length >= limit) break;
  }
  return sources;
}

export function withSmartBadge(answer: string, show: boolean): string {
  const trimmed = answer.trim();
  if (!show || !trimmed) return trimmed;
  if (trimmed.includes("⚡ Gemini 4 Hydrogen")) return trimmed;
  return `${trimmed}\n\n⚡ Gemini 4 Hydrogen`;
}

export function withCitations(answer: string, sources: WebSource[]): string {
  const trimmed = answer.trim();
  if (sources.length === 0) return trimmed;
  const lines = sources.map((source, index) => `${index + 1}. ${source.title}\n${source.url}`);
  return `${trimmed}\n\nแหล่งอ้างอิง:\n${lines.join("\n")}`;
}

export interface BackupTarget {
  provider: "openrouter" | "openai";
  apiKey: string;
  model: string;
}

export function externalBackup(config: Pick<AppConfig, "openrouterApiKey" | "openaiApiKey">): BackupTarget | null {
  if (config.openrouterApiKey) {
    return { provider: "openrouter", apiKey: config.openrouterApiKey, model: "google/gemini-2.5-flash" };
  }
  if (config.openaiApiKey) {
    return { provider: "openai", apiKey: config.openaiApiKey, model: "gpt-4o-mini" };
  }
  return null;
}
