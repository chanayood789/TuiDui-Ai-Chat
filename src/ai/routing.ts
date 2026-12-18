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

const NON_RESEARCH_REQUEST =
  /^(?:สวัสดี|หวัดดี|ดีครับ|ดีจ้า|hello|hi|hey|ขอบคุณ|ขอบใจ|โอเค|ok|รับทราบ|555+|ฝันดี|ราตรีสวัสดิ์|บาย|ลาก่อน|กินข้าว(?:หรือ)?ยัง|ส่งลิงก์ตัวอย่างให้หน่อย)(?:ครับ|ค่ะ|คับ|จ้า|นะ)?[.!！?？\s]*$/i;
const CREATIVE_OR_TRANSFORM_REQUEST =
  /^(?:ช่วย)?\s*(?:แต่ง|เขียน|ร่าง|ปรับคำ|เรียบเรียง|แปล|สรุปข้อความ|สรุปไฟล์|สรุปเอกสาร|ย่อข้อความ|แก้ไวยากรณ์|ตรวจคำผิด|คิดแคปชั่น|คิดชื่อ|สร้างเรื่อง|แต่งเรื่อง|เขียนกลอน|เขียนนิยาย)\b/i;

const ANALYSIS_ONLY_REQUEST = /^(?:ช่วย)?\s*(?:วิเคราะห์|ประเมิน|ตรวจสอบ|อธิบาย)/i;
const STICKER_FOLLOWUP_CHAT = /(?:ไหนวะ|ไหนอะ|ไหนอ่ะ|มีแต่ข้อความ|ยังไม่เห็นสติกเกอร์|ไม่เห็นสติกเกอร์)/u;
const PERSONAL_CHAT_REQUEST =
  /^(?:(?:มึง|คุณ|เธอ|นาย|แก|เรา|ตุ๋ยดุ้ย)\s*)?(?:ชื่อ(?:อะไร|ว่าอะไร|เล่นอะไร)|เป็นใคร|คือใคร|จำฉันได้ไหม|จำเราได้ไหม)(?:\s*(?:วะ|เหรอ|หรอ|ครับ|คะ|ไหม|มั้ย))?[?？.!！\s]*$/i;

export function wantsWebSearch(text: string): boolean {
  const value = text.trim();
  if (!value || NON_RESEARCH_REQUEST.test(value) || CREATIVE_OR_TRANSFORM_REQUEST.test(value) || PERSONAL_CHAT_REQUEST.test(value) || STICKER_FOLLOWUP_CHAT.test(value)) return false;
  // Sticker requests are social chat actions, not factual research requests.
  if (/(?:ส่ง|ขอ|เอา)\s*สติกเกอร์|สติกเกอร์\s*(?:ให้หน่อย|ให้กู|ให้ฉัน|ให้ผม)/u.test(value)) return false;
  if (ANALYSIS_ONLY_REQUEST.test(value) && !wantsLiveInfo(value) && !EXPLICIT_SEARCH.test(value)) return false;
  // Search by default for substantive questions and requests. Topic keywords are
  // only hints; factual requests must not be missed just because the topic is new.
  return EXPLICIT_SEARCH.test(value) || wantsLiveInfo(value) || value.length >= 12 || /[?？]/.test(value);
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
  return model === "gemini-4-hydrogen" || (model === smartModel && /hydrogen/i.test(model));
}

/** User-visible `แหล่งอ้างอิง:` list. One or two sites is enough on a phone. */
export const MAX_VISIBLE_SOURCES = 2;
/** Normal chat and live search need room for a short explanation, not a one-liner. */
export const MIN_CHAT_OUTPUT_TOKENS = 1024;
/** Deep, /pro, and the hydrogen model can go further without being clipped. */
export const DEEP_OUTPUT_TOKENS = 2048;
const ABSOLUTE_OUTPUT_TOKEN_CAP = 4096;
const SMART_BADGE = "⚡ Gemini 4 Hydrogen";

export interface OutputTokenOptions {
  /** Explicit /pro, deep preference, or an auto-routed complex question. */
  deep?: boolean;
  /** Chat and live search. Image and document calls stay on the configured cap. */
  chat?: boolean;
}

function positiveTokenCount(configured: number, fallback: number): number {
  if (!Number.isFinite(configured) || configured <= 0) return fallback;
  return Math.min(configured, ABSOLUTE_OUTPUT_TOKEN_CAP);
}

export function outputTokenCap(
  model: string,
  configured: number,
  smartModel: string,
  options?: OutputTokenOptions,
): number {
  const deep = Boolean(options?.deep) || isHydrogenModel(model, smartModel);
  if (deep) return Math.max(DEEP_OUTPUT_TOKENS, positiveTokenCount(configured, DEEP_OUTPUT_TOKENS));
  if (options?.chat) return Math.max(MIN_CHAT_OUTPUT_TOKENS, positiveTokenCount(configured, MIN_CHAT_OUTPUT_TOKENS));
  return configured;
}

const MULTI_PART_SUFFIXES = new Set([
  "co.th",
  "or.th",
  "ac.th",
  "go.th",
  "in.th",
  "net.th",
  "co.uk",
  "org.uk",
  "com.au",
  "co.jp",
  "com.br",
  "co.id",
  "com.sg",
]);

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^(?:www\.|m\.|mobile\.)/i, "");
}

/** News portals and grounding redirects wrap many publishers under one host. */
function isAggregatorHost(hostname: string): boolean {
  const host = bareHost(hostname);
  if (host === "news.google.com" || host.endsWith(".news.google.com")) return true;
  if (host === "news.google.co.th" || host.endsWith(".news.google.co.th")) return true;
  if (host === "vertexaisearch.cloud.google.com" || host.endsWith(".vertexaisearch.cloud.google.com")) return true;
  if (host === "bing.com" || host.endsWith(".bing.com")) return true;
  if (host === "news.yahoo.com" || host.endsWith(".news.yahoo.com")) return true;
  return false;
}

function siteKey(hostname: string): string {
  const host = bareHost(hostname);
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_PART_SUFFIXES.has(lastTwo) && parts.length >= 3) return parts.slice(-3).join(".");
  return lastTwo;
}

function citationSiteKey(url: string): string | null {
  try {
    const host = new URL(url).hostname;
    if (!host || isAggregatorHost(host)) return null;
    return siteKey(host);
  } catch {
    return null;
  }
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0 && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function urlKey(url: string): string {
  try {
    const parsed = new URL(url.trim());
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(?:utm_|fbclid$|gclid$|igshid$|mc_eid$|ref$|ref_src$)/i.test(key)) parsed.searchParams.delete(key);
    }
    const params = [...parsed.searchParams.entries()].sort(([left], [right]) => left.localeCompare(right));
    parsed.search = "";
    for (const [key, value] of params) parsed.searchParams.append(key, value);
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return url.trim();
  }
}

function titleKey(title: string, url: string): string {
  const trimmed = title.trim();
  if (!trimmed || trimmed === url.trim()) return "";
  return trimmed
    .toLocaleLowerCase("th")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Highest-ranked unique sources. Drops repeated URLs, titles, and sites.
 * Aggregator hosts (Google News, Bing, grounding redirects) stay distinct by title.
 */
export function selectTopSources(sources: readonly WebSource[], limit = MAX_VISIBLE_SOURCES): WebSource[] {
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : MAX_VISIBLE_SOURCES;
  if (cap === 0) return [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const seenSites = new Set<string>();
  const picked: WebSource[] = [];
  for (const source of sources) {
    const url = source.url.trim();
    if (!isHttpUrl(url)) continue;
    const normalizedUrl = urlKey(url);
    if (seenUrls.has(normalizedUrl)) continue;
    const title = source.title.trim() || url;
    const normalizedTitle = titleKey(title, url);
    if (normalizedTitle && seenTitles.has(normalizedTitle)) continue;
    const site = citationSiteKey(url);
    if (site && seenSites.has(site)) continue;
    seenUrls.add(normalizedUrl);
    if (normalizedTitle) seenTitles.add(normalizedTitle);
    if (site) seenSites.add(site);
    picked.push({ title, url });
    if (picked.length >= cap) break;
  }
  return picked;
}

const CITATION_HEADER = "(?:แหล่งอ้างอิง|อ้างอิง|sources?|references?)";
const CITATION_HEADER_LINE = new RegExp(
  `^[ \\t]*[*_]*${CITATION_HEADER}(?![A-Za-z\\u0E00-\\u0E7F])[*_]*[ \\t]*([:：])?[ \\t]*([\\s\\S]*)$`,
  "i",
);
const INLINE_CITATION = new RegExp(
  `^(.*\\S)[ \\t]+[*_]*${CITATION_HEADER}(?![A-Za-z\\u0E00-\\u0E7F])[*_]*[ \\t]*[:：][ \\t]+(.+)$`,
  "i",
);

function citationFragment(rest: string): boolean {
  const value = rest.trim();
  if (!value) return false;
  if (/^(?:\d{1,2}[.)]|[-•*])\s+\S/.test(value)) return true;
  if (!/https?:\/\//i.test(value) || value.length > 700) return false;
  const before = value.split(/https?:\/\//i)[0] ?? "";
  const thai = before.match(/[\u0E00-\u0E7F]/g)?.length ?? 0;
  return thai <= 12 && before.length <= 80;
}

function headerOnLine(line: string): { rest: string } | null {
  const match = CITATION_HEADER_LINE.exec(line);
  if (!match) return null;
  const rest = (match[2] ?? "").replace(/^[*_\s]+/, "").trim();
  if (!match[1] && rest) return null;
  if (match[1] && rest && !citationFragment(rest)) return null;
  return { rest };
}

function hasThaiSentence(line: string): boolean {
  return (line.match(/[\u0E00-\u0E7F]/g)?.length ?? 0) >= 12;
}

function looksLikeCitationTail(tail: string): boolean {
  const text = tail.trim();
  if (!text) return true;
  if (text.length > 1800) return false;
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return true;
  if (lines.length > 14) return false;
  let evidence = 0;
  for (const line of lines) {
    const hasUrl = /https?:\/\//i.test(line);
    const listed = /^(?:\d{1,2}[.)]|[-•*])\s+\S/.test(line);
    if (hasUrl || (listed && !(hasThaiSentence(line) && line.length > 40))) {
      evidence += 1;
      continue;
    }
    if (listed) return false;
    if (line.length <= 80 && !hasThaiSentence(line)) continue;
    return false;
  }
  return evidence > 0;
}

function stripInlineTrailingCitation(text: string): string {
  const lines = text.split("\n");
  let index = lines.length - 1;
  while (index >= 0 && !(lines[index] ?? "").trim()) index -= 1;
  if (index < 0) return text;
  const match = INLINE_CITATION.exec((lines[index] ?? "").trim());
  const prefix = match?.[1]?.trim() ?? "";
  const rest = match?.[2]?.trim() ?? "";
  if (!prefix || prefix.length < 4 || !citationFragment(rest)) return text;
  const next = [...lines];
  next[index] = prefix;
  return next.join("\n").trim();
}

/**
 * Remove a citation list the model appended. Returns "" when the whole answer
 * was only that list. Call this only when the app is about to add its own sources.
 */
export function stripTrailingCitationBlock(answer: string): string {
  const text = answer.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/[ \t]+$/gm, "").trim();
  const lines = text.split("\n");
  let headerIndex = -1;
  let headerRest = "";
  for (let index = 0; index < lines.length; index += 1) {
    const header = headerOnLine(lines[index] ?? "");
    if (!header) continue;
    headerIndex = index;
    headerRest = header.rest;
  }
  if (headerIndex >= 0) {
    const tail = [headerRest, ...lines.slice(headerIndex + 1)].filter((line) => line.trim()).join("\n");
    if (looksLikeCitationTail(tail)) return lines.slice(0, headerIndex).join("\n").trim();
  }
  return stripInlineTrailingCitation(text);
}

function splitSmartBadge(answer: string): { body: string; badge: boolean } {
  const trimmed = answer.trim();
  if (!trimmed.endsWith(SMART_BADGE)) return { body: trimmed, badge: false };
  return { body: trimmed.slice(0, -SMART_BADGE.length).trim(), badge: true };
}


export function extractGroundingSources(payload: unknown, limit = MAX_VISIBLE_SOURCES): WebSource[] {
  if (!payload || typeof payload !== "object") return [];
  const candidates = (payload as { candidates?: unknown[] }).candidates;
  const first = candidates?.[0];
  if (!first || typeof first !== "object") return [];
  const metadata = (first as { groundingMetadata?: { groundingChunks?: unknown[]; groundingSupports?: unknown[] } }).groundingMetadata;
  const chunks = metadata?.groundingChunks;
  const supports = metadata?.groundingSupports;
  if (!Array.isArray(chunks) || !Array.isArray(supports)) return [];
  // Cite only chunks linked to grounded answer segments, never every search result.
  const supportedIndexes = new Set<number>();
  for (const support of supports) {
    if (!support || typeof support !== "object") continue;
    const indexes = (support as { groundingChunkIndices?: unknown }).groundingChunkIndices;
    if (!Array.isArray(indexes)) continue;
    for (const index of indexes) {
      if (Number.isInteger(index) && Number(index) >= 0 && Number(index) < chunks.length) supportedIndexes.add(Number(index));
    }
  }
  if (supportedIndexes.size === 0) return [];
  const raw: WebSource[] = [];
  for (const [chunkIndex, chunk] of chunks.entries()) {
    if (!supportedIndexes.has(chunkIndex)) continue;
    if (!chunk || typeof chunk !== "object") continue;
    const web = (chunk as { web?: { uri?: unknown; title?: unknown } }).web;
    const url = typeof web?.uri === "string" ? web.uri.trim() : "";
    if (!url) continue;
    const title = typeof web?.title === "string" && web.title.trim() ? web.title.trim() : url;
    raw.push({ title, url });
  }
  return selectTopSources(raw, limit);
}

export function withSmartBadge(answer: string, show: boolean): string {
  const trimmed = answer.trim();
  if (!show || !trimmed) return trimmed;
  if (trimmed.includes(SMART_BADGE)) return trimmed;
  return `${trimmed}\n\n${SMART_BADGE}`;
}

export function withCitations(answer: string, sources: WebSource[]): string {
  const picked = selectTopSources(sources, MAX_VISIBLE_SOURCES);
  const trimmed = answer.trim();
  if (picked.length === 0) return trimmed;
  const peeled = splitSmartBadge(trimmed);
  const prose = stripTrailingCitationBlock(peeled.body).trim();
  const lines = picked.map((source, index) => `${index + 1}. ${source.title}\n${source.url}`);
  const block = `แหล่งอ้างอิง:\n${lines.join("\n")}`;
  if (!prose) return peeled.badge ? `${block}\n\n${SMART_BADGE}` : block;
  const head = peeled.badge ? `${prose}\n\n${SMART_BADGE}` : prose;
  return `${head}\n\n${block}`;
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
