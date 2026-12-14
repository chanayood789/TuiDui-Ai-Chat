import type { AiMode } from "@/src/db/types";
import { resolveGeminiApiKeys, type AppConfig, type AiProviderName } from "@/src/config";
import {
  GEMINI_KEY_COOLDOWN_MS,
  chainForConfig,
  externalBackup,
  extractGroundingSources,
  geminiKeyAttemptOrder,
  isHydrogenModel,
  isKeyFailoverFailure,
  isQuotaExhausted,
  isRetryableFailure,
  isSearchToolRejection,
  isTimeoutError,
  outputTokenCap,
  routeChat,
  shouldGroundSearch,
  withCitations,
  withSmartBadge,
  type WebSource,
} from "@/src/ai/routing";
import {
  SEARCH_REPLY_RULES,
  fetchLiveWebResults,
  formatLiveSearchContext,
  liveCitationSources,
  type LiveSearchSource,
  type NewsItem,
} from "@/src/ai/web-search";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  system: string;
  history: ChatTurn[];
  user: string;
  aiMode?: AiMode;
  webSearchEnabled?: boolean;
}

export interface AiClient {
  readonly enabled: boolean;
  readonly provider: AiProviderName | "none";
  chat(input: ChatRequest): Promise<string>;
  describeImage(input: { mimeType: string; bytes: Uint8Array; prompt?: string; webSearch?: boolean }): Promise<string>;
  summarizeDocument(input: { filename: string; text: string; pdfBytes?: Uint8Array }): Promise<string>;
}

export const MIN_EXTRACTED_TEXT = 40;

export const LIVE_SEARCH_UNAVAILABLE =
  "ตอนนี้ค้นหาข้อมูลสดจากเว็บไม่ได้ชั่วคราวครับ ลองใหม่อีกครั้งในอีกสักครู่นะครับ";

export type SearchSource = "grounding" | LiveSearchSource;

export type SummaryMode = "text" | "pdf" | "none";

/** Prefer extracted text over sending a raw PDF, to keep free-tier calls small. */
export function summaryMode(text: string, hasPdfBytes: boolean, provider: AiProviderName | "none"): SummaryMode {
  if (text.trim().length >= MIN_EXTRACTED_TEXT) return "text";
  if (hasPdfBytes && provider === "gemini") return "pdf";
  return "none";
}

const IMAGE_PROMPT =
  "สรุปภาพนี้เป็นภาษาไทยสั้นๆ ไม่เกิน 4 ประโยค เน้นข้อความที่อ่านได้ วันที่ ตัวเลข และสิ่งที่ควรจำ ถ้าเป็นเอกสารหรือใบเสร็จให้ดึงรายการสำคัญ";

const DOC_PROMPT =
  "สรุปเอกสารนี้เป็นภาษาไทยให้กระชับ เน้นหัวข้อ วันที่ จำนวนเงิน และสิ่งที่ต้องทำ ถ้ามี อย่าคัดลอกทั้งไฟล์";

class ProviderHttpError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, body: string) {
    super(`upstream ${status}`);
    this.name = "ProviderHttpError";
    this.status = status;
    this.body = body.slice(0, 400);
  }
}

function disabled(): AiClient {
  return {
    enabled: false,
    provider: "none",
    async chat() {
      throw new Error("AI is not configured");
    },
    async describeImage() {
      throw new Error("AI is not configured");
    },
    async summarizeDocument() {
      throw new Error("AI is not configured");
    },
  };
}

function providerKey(config: AppConfig): string {
  if (config.aiProvider === "openai") return config.openaiApiKey;
  if (config.aiProvider === "openrouter") return config.openrouterApiKey;
  return resolveGeminiApiKeys(config)[0] ?? "";
}

async function readError(response: Response): Promise<string> {
  const body = await response.text();
  return body.slice(0, 400);
}

function geminiPartsText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const candidates = (payload as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> }).candidates;
  const parts = candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((part) => part && !part.thought && typeof part.text === "string")
    .map((part) => part.text ?? "")
    .join("")
    .trim();
}

function logAi(event: {
  provider: string;
  model: string;
  fallback: boolean;
  search: boolean;
  searchSource: SearchSource;
  keyIndex?: number;
}): void {
  console.info(
    JSON.stringify({
      scope: "tuidui.ai",
      provider: event.provider,
      model: event.model,
      fallback: event.fallback,
      search: event.search,
      searchSource: event.searchSource,
      ...(event.keyIndex ? { keyIndex: event.keyIndex } : {}),
    }),
  );
}

function redactSecret(body: string, apiKey: string): string {
  if (!apiKey) return body;
  return body.split(apiKey).join("[redacted]");
}

function logGeminiUpstream(event: {
  model: string;
  status: number;
  webSearch: boolean;
  body: string;
  keyIndex: number;
}): void {
  console.error(
    JSON.stringify({
      scope: "tuidui.ai",
      message: "gemini upstream",
      model: event.model,
      status: event.status,
      webSearch: event.webSearch,
      keyIndex: event.keyIndex,
      body: event.body.slice(0, 300),
    }),
  );
}

function geminiBody(input: {
  model: string;
  smartModel: string;
  system: string;
  parts: unknown[];
  maxOutputTokens: number;
  temperature: number;
  thinking: boolean;
  search: boolean;
  deep?: boolean;
  chat?: boolean;
}): Record<string, unknown> {
  const hydrogen = isHydrogenModel(input.model, input.smartModel);
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: outputTokenCap(input.model, input.maxOutputTokens, input.smartModel, {
      deep: input.deep,
      chat: input.chat,
    }),
  };
  if (!hydrogen) {
    generationConfig.temperature = input.temperature;
    if (input.thinking) generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  return {
    systemInstruction: { parts: [{ text: input.system }] },
    contents: [{ role: "user", parts: input.parts }],
    generationConfig,
    ...(input.search ? { tools: [{ google_search: {} }] } : {}),
  };
}

async function geminiOnce(input: {
  apiKey: string;
  keyIndex: number;
  model: string;
  smartModel: string;
  system: string;
  parts: unknown[];
  maxOutputTokens: number;
  temperature: number;
  search: boolean;
  deep?: boolean;
  chat?: boolean;
  fetchImpl: typeof fetch;
}): Promise<{ text: string; raw: unknown; search: boolean }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent`;
  const hydrogen = isHydrogenModel(input.model, input.smartModel);
  const variants = hydrogen
    ? [{ thinking: false, search: input.search }]
    : [
        { thinking: true, search: input.search },
        { thinking: false, search: input.search },
      ];

  const send = async (variant: { thinking: boolean; search: boolean }) => {
    const timeout = hydrogen ? 20_000 : 12_000;
    return input.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": input.apiKey,
      },
      body: JSON.stringify(
        geminiBody({
          model: input.model,
          smartModel: input.smartModel,
          system: input.system,
          parts: input.parts,
          maxOutputTokens: input.maxOutputTokens,
          temperature: input.temperature,
          thinking: variant.thinking,
          search: variant.search,
          deep: input.deep,
          chat: input.chat,
        }),
      ),
      signal: AbortSignal.timeout(timeout),
    });
  };

  let lastError: ProviderHttpError | null = null;
  for (let index = 0; index < variants.length; index += 1) {
    const variant = variants[index]!;
    let response: Response;
    try {
      response = await send(variant);
    } catch (error) {
      if (isTimeoutError(error)) throw error;
      throw error;
    }
    if (response.ok) {
      const raw = await response.json();
      const text = geminiPartsText(raw);
      if (!text) throw new Error("Gemini returned an empty response");
      return { text, raw, search: variant.search };
    }
    const body = redactSecret(await readError(response), input.apiKey);
    logGeminiUpstream({
      model: input.model,
      status: response.status,
      webSearch: variant.search,
      keyIndex: input.keyIndex,
      body,
    });
    const error = new ProviderHttpError(response.status, body);
    if (isRetryableFailure(response.status, body)) throw error;
    // Keep google_search on this failure so a later model can still ground.
    // The chain drops search only after every model has rejected it.
    if (variant.search && isSearchToolRejection(response.status, body)) throw error;
    if (response.status === 400 && variant.thinking && index < variants.length - 1) {
      lastError = error;
      continue;
    }
    throw error;
  }
  throw lastError ?? new Error("Gemini request failed");
}

async function openaiGenerate(input: {
  provider: "openai" | "openrouter";
  apiKey: string;
  model: string;
  messages: unknown[];
  maxOutputTokens: number;
  temperature: number;
  fetchImpl: typeof fetch;
}): Promise<string> {
  const url =
    input.provider === "openrouter"
      ? "https://openrouter.ai/api/v1/chat/completions"
      : "https://api.openai.com/v1/chat/completions";
  const tokenField = input.provider === "openai" ? "max_completion_tokens" : "max_tokens";
  let response: Response;
  try {
    response = await input.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.apiKey}`,
        ...(input.provider === "openrouter"
          ? { "HTTP-Referer": "https://tuidui.app", "X-Title": "TuiDui" }
          : {}),
      },
      body: JSON.stringify({
        model: input.model,
        temperature: input.temperature,
        [tokenField]: input.maxOutputTokens,
        messages: input.messages,
      }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch (error) {
    if (isTimeoutError(error)) throw error;
    throw error;
  }
  if (!response.ok) throw new ProviderHttpError(response.status, await readError(response));
  const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = payload.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new Error(`${input.provider} returned an empty response`);
  return text;
}

function historyParts(history: ChatTurn[], user: string): unknown[] {
  return [
    ...history.flatMap((turn) => [{ text: `${turn.role === "assistant" ? "ผู้ช่วย" : "ผู้ใช้"}: ${turn.content}` }]),
    { text: user },
  ];
}

function isChainRetryable(error: unknown, search: boolean): boolean {
  if (isTimeoutError(error)) return true;
  if (!(error instanceof ProviderHttpError)) return false;
  if (isRetryableFailure(error.status, error.body)) return true;
  return search && isSearchToolRejection(error.status, error.body);
}

type GeminiFailureAction = "next-key" | "next-model" | "stop";

/** Quota and auth errors rotate keys. Other retryable errors rotate models. */
function geminiFailureAction(error: unknown, search: boolean): GeminiFailureAction {
  if (error instanceof ProviderHttpError && isKeyFailoverFailure(error.status, error.body)) return "next-key";
  if (isChainRetryable(error, search)) return "next-model";
  return "stop";
}

/** Cooldown by slot index only. The map never stores key material. */
const keyCooldownUntil = new Map<number, number>();
let geminiKeyClock = (): number => Date.now();

/** Test hook. Clears in-memory key cooldowns and restores the real clock. */
export function resetGeminiKeyCooldowns(): void {
  keyCooldownUntil.clear();
  geminiKeyClock = () => Date.now();
}

/** Test hook. Cooldown checks read this clock instead of Date.now. */
export function setGeminiKeyClock(now: () => number): void {
  geminiKeyClock = now;
}

function isKeyCooling(index: number): boolean {
  const until = keyCooldownUntil.get(index);
  if (until === undefined) return false;
  if (until <= geminiKeyClock()) {
    keyCooldownUntil.delete(index);
    return false;
  }
  return true;
}

function rememberQuotaHit(index: number, error: unknown): void {
  if (!(error instanceof ProviderHttpError) || !isQuotaExhausted(error.status, error.body)) return;
  keyCooldownUntil.set(index, geminiKeyClock() + GEMINI_KEY_COOLDOWN_MS);
}

async function geminiWithFallback(input: {
  config: AppConfig;
  selected: string;
  system: string;
  parts: unknown[];
  temperature: number;
  search: boolean;
  deep?: boolean;
  chat?: boolean;
  fetchImpl: typeof fetch;
}): Promise<{ text: string; raw: unknown; model: string; fallback: boolean; search: boolean; keyIndex: number }> {
  const keys = resolveGeminiApiKeys(input.config);
  const models = chainForConfig(input.config, input.selected);
  let lastError: unknown = new Error("Gemini request failed");
  for (let modelIndex = 0; modelIndex < models.length; modelIndex += 1) {
    const model = models[modelIndex]!;
    const keyOrder = geminiKeyAttemptOrder(keys.length, isKeyCooling);
    if (keyOrder.length === 0) break;
    for (const index of keyOrder) {
      const apiKey = keys[index];
      if (!apiKey) continue;
      try {
        const result = await geminiOnce({
          apiKey,
          keyIndex: index + 1,
          model,
          smartModel: input.config.aiSmartModel,
          system: input.system,
          parts: input.parts,
          maxOutputTokens: input.config.aiMaxOutputTokens,
          temperature: input.temperature,
          search: input.search,
          deep: input.deep,
          chat: input.chat,
          fetchImpl: input.fetchImpl,
        });
        return { ...result, model, fallback: modelIndex > 0, keyIndex: index + 1 };
      } catch (error) {
        lastError = error;
        const action = geminiFailureAction(error, input.search);
        if (action === "stop") throw error;
        if (action === "next-key") {
          rememberQuotaHit(index, error);
          continue;
        }
        break;
      }
    }
  }
  throw lastError;
}

function ensureLiveCitations(answer: string, items: NewsItem[]): string {
  return withCitations(answer, liveCitationSources(items));
}

function headlineFallback(items: NewsItem[]): string {
  const lines = items.slice(0, 5).map((item, index) => {
    const source = item.source ? ` — ${item.source}` : "";
    const when = item.when ? ` (${item.when})` : "";
    return `${index + 1}. ${item.title}${source}${when}`;
  });
  return `สรุปจากข่าวล่าสุดได้เท่านี้ครับ\n${lines.join("\n")}`;
}

function decorate(input: {
  text: string;
  raw: unknown;
  model: string;
  search: boolean;
  explicitPro: boolean;
  smartModel: string;
}): string {
  const badge = input.explicitPro && input.model === input.smartModel;
  const cited = withCitations(withSmartBadge(input.text, badge), input.search ? extractGroundingSources(input.raw) : []);
  return cited;
}

export function createAiClient(config: AppConfig, fetchImpl: typeof fetch = fetch): AiClient {
  const key = providerKey(config);
  if (!key) return disabled();
  const provider = config.aiProvider;
  const cap = config.aiMaxOutputTokens;

  const chat = async (input: ChatRequest): Promise<string> => {
    const decision = routeChat({
      text: input.user,
      aiMode: input.aiMode ?? "auto",
      fastModel: config.aiModel,
      smartModel: config.aiSmartModel,
    });
    const userText = decision.cleanedText || input.user.trim();
    const search = provider === "gemini" && shouldGroundSearch(userText, input.webSearchEnabled !== false);
    const deep =
      decision.explicit === "pro" ||
      decision.reason === "preference-deep" ||
      decision.reason === "auto-complex";
    const chatTokens = outputTokenCap(decision.model, cap, config.aiSmartModel, { chat: true, deep });
    const parts = historyParts(input.history, userText);
    const runGemini = (system: string, useSearch: boolean) =>
      geminiWithFallback({
        config,
        selected: decision.model,
        system,
        parts,
        temperature: 0.7,
        search: useSearch,
        deep,
        chat: true,
        fetchImpl,
      });

    if (provider === "gemini" && search) {
      try {
        const result = await runGemini(`${input.system}\n\n${SEARCH_REPLY_RULES}`, true);
        logAi({
          provider: "gemini",
          model: result.model,
          fallback: result.fallback,
          search: true,
          searchSource: "grounding",
          keyIndex: result.keyIndex,
        });
        const groundedSources = extractGroundingSources(result.raw);
        if (groundedSources.length === 0) {
          logAi({
            provider: "gemini",
            model: result.model,
            fallback: result.fallback,
            search: true,
            searchSource: "none",
            keyIndex: result.keyIndex,
          });
          return "ค้นหาแล้ว แต่ยังไม่พบแหล่งข้อมูลที่ตรวจสอบและใช้อ้างอิงได้เพียงพอ จึงไม่ขอสรุปเป็นข้อเท็จจริงหรือคาดเดาให้ครับ ลองถามใหม่อีกครั้งได้ครับ";
        }
        return withCitations(
          withSmartBadge(result.text, decision.explicit === "pro" && result.model === config.aiSmartModel),
          groundedSources,
        );
      } catch (error) {
        console.error("gemini grounding failed", error instanceof Error ? error.message : error);
        const live = await fetchLiveWebResults(userText, fetchImpl);
        if (live.items.length > 0 && live.source !== "none") {
          const system = `${input.system}\n\n${formatLiveSearchContext(live.items, new Date())}`;
          try {
            const result = await runGemini(system, false);
            logAi({
              provider: "gemini",
              model: result.model,
              fallback: result.fallback,
              search: false,
              searchSource: live.source,
              keyIndex: result.keyIndex,
            });
            return ensureLiveCitations(
              decorate({
                text: result.text,
                raw: result.raw,
                model: result.model,
                search: false,
                explicitPro: decision.explicit === "pro",
                smartModel: config.aiSmartModel,
              }),
              live.items,
            );
          } catch (synthError) {
            const exhausted =
              isTimeoutError(synthError) ||
              (synthError instanceof ProviderHttpError && isRetryableFailure(synthError.status, synthError.body));
            const backup = exhausted ? externalBackup(config) : null;
            if (backup) {
              try {
                const text = await openaiGenerate({
                  provider: backup.provider,
                  apiKey: backup.apiKey,
                  model: backup.model,
                  maxOutputTokens: chatTokens,
                  temperature: 0.4,
                  fetchImpl,
                  messages: [
                    { role: "system", content: system },
                    ...input.history.map((turn) => ({ role: turn.role, content: turn.content })),
                    { role: "user", content: userText },
                  ],
                });
                logAi({
                  provider: backup.provider,
                  model: backup.model,
                  fallback: true,
                  search: false,
                  searchSource: live.source,
                });
                return ensureLiveCitations(text, live.items);
              } catch (backupError) {
                console.error("live search backup failed", backupError instanceof Error ? backupError.message : backupError);
              }
            }
            logAi({ provider: "gemini", model: decision.model, fallback: true, search: false, searchSource: live.source });
            return ensureLiveCitations(headlineFallback(live.items), live.items);
          }
        }
        logAi({ provider: "gemini", model: decision.model, fallback: true, search: false, searchSource: "none" });
        return LIVE_SEARCH_UNAVAILABLE;
      }
    }

    if (provider === "gemini") {
      try {
        const result = await runGemini(input.system, false);
        logAi({
          provider: "gemini",
          model: result.model,
          fallback: result.fallback,
          search: false,
          searchSource: "none",
          keyIndex: result.keyIndex,
        });
        return decorate({
          text: result.text,
          raw: result.raw,
          model: result.model,
          search: false,
          explicitPro: decision.explicit === "pro",
          smartModel: config.aiSmartModel,
        });
      } catch (error) {
        const exhausted =
          isTimeoutError(error) ||
          (error instanceof ProviderHttpError && isRetryableFailure(error.status, error.body));
        const backup = exhausted ? externalBackup(config) : null;
        if (!backup) throw error;
        const text = await openaiGenerate({
          provider: backup.provider,
          apiKey: backup.apiKey,
          model: backup.model,
          maxOutputTokens: chatTokens,
          temperature: 0.7,
          fetchImpl,
          messages: [
            { role: "system", content: input.system },
            ...input.history.map((turn) => ({ role: turn.role, content: turn.content })),
            { role: "user", content: userText },
          ],
        });
        logAi({ provider: backup.provider, model: backup.model, fallback: true, search: false, searchSource: "none" });
        return text;
      }
    }

    const text = await openaiGenerate({
      provider,
      apiKey: key,
      model: config.aiModel,
      maxOutputTokens: chatTokens,
      temperature: 0.7,
      fetchImpl,
      messages: [
        { role: "system", content: input.system },
        ...input.history.map((turn) => ({ role: turn.role, content: turn.content })),
        { role: "user", content: userText },
      ],
    });
    logAi({ provider, model: config.aiModel, fallback: false, search: false, searchSource: "none" });
    return text;
  };

  return {
    enabled: true,
    provider,
    chat,
    async describeImage({ mimeType, bytes, prompt: customPrompt, webSearch = false }) {
      const prompt = customPrompt?.trim() || IMAGE_PROMPT;
      if (provider === "gemini") {
        const verificationRules = webSearch
          ? "\\n\\nกฎตรวจสอบข้อเท็จจริงจากเว็บ: ใช้ Google Search ตรวจสอบชื่อร้าน แบรนด์ สาขา ประเทศ และสถานที่ที่อนุมานจากภาพก่อนสรุป ตรวจสอบแหล่งข้อมูลทางการและแหล่งที่น่าเชื่อถือ แยกสาขาปัจจุบันออกจากข้อมูลในอดีต ห้ามใช้การมีแบรนด์อยู่ในประเทศหนึ่งเป็นหลักฐานว่าภาพถ่ายที่ประเทศนั้น ห้ามเดาประเทศจากโลโก้หรือบรรยากาศ หากผลค้นหาไม่ยืนยัน ให้บอกว่ายังระบุไม่ได้อย่างแน่ชัดและอธิบายหลักฐานที่ขาด ห้ามแต่งแหล่งอ้างอิง"
          : "";
        const result = await geminiWithFallback({
          config,
          selected: config.aiVisionModel,
          system: `คุณคือตุ๋ยดุ้ย วิเคราะห์ภาพอย่างระมัดระวังและตอบเป็นภาษาไทย${webSearch ? " เมื่อถามข้อมูลสถานที่หรือแบรนด์ ต้องตรวจสอบด้วย Google Search ก่อนตอบ ห้ามเดา" : ""}`,
          parts: [{ text: `${prompt}${verificationRules}` }, { inlineData: { mimeType, data: Buffer.from(bytes).toString("base64") } }],
          temperature: 0.3,
          search: webSearch,
          deep: webSearch,
          fetchImpl,
        });
        const sources = webSearch ? extractGroundingSources(result.raw) : [];
        logAi({
          provider: "gemini",
          model: result.model,
          fallback: result.fallback,
          search: webSearch,
          searchSource: webSearch ? "grounding" : "none",
          keyIndex: result.keyIndex,
        });
        if (!webSearch) return result.text;
        const cited = withCitations(result.text, sources);
        return sources.length > 0
          ? cited
          : `${cited}\\n\\nหมายเหตุ: ยังไม่พบแหล่งข้อมูลออนไลน์ที่ยืนยันสถานที่หรือสาขานี้ได้ จึงไม่ควรฟันธงจากภาพเพียงอย่างเดียว`;
      }
      const dataUrl = `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;
      const safePrompt = webSearch
        ? `${prompt}\\n\\nข้อจำกัด: ผู้ให้บริการ AI รอบนี้ไม่มีเครื่องมือค้นเว็บ จึงห้ามอ้างว่าได้ตรวจสอบข้อมูลออนไลน์หรือฟันธงประเทศ/สาขาจากโลโก้และบรรยากาศ หากหลักฐานในภาพไม่ชัด ให้ระบุว่ายังยืนยันไม่ได้`
        : prompt;
      const answer = await openaiGenerate({
        provider,
        apiKey: key,
        model: config.aiVisionModel,
        maxOutputTokens: Math.min(cap, 500),
        temperature: 0.3,
        fetchImpl,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: safePrompt },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      });
      return webSearch
        ? `${answer}\\n\\nหมายเหตุ: ผู้ให้บริการ AI ที่ตั้งค่าอยู่ยังไม่รองรับการค้นเว็บในขั้นตอนวิเคราะห์ภาพนี้ จึงยังยืนยันสถานที่จากแหล่งข้อมูลภายนอกไม่ได้`
        : answer;
    },
    async summarizeDocument({ filename, text, pdfBytes }) {
      const mode = summaryMode(text, Boolean(pdfBytes?.byteLength), provider);
      if (mode === "none") throw new Error("UNREADABLE");
      const clipped = text.trim().slice(0, 12_000);
      const instruction = `${DOC_PROMPT}\nชื่อไฟล์: ${filename}`;
      if (mode === "text") {
        if (provider === "gemini") {
          const result = await geminiWithFallback({
            config,
            selected: config.aiModel,
            system: "สรุปเอกสารภาษาไทยให้สั้น",
            parts: [{ text: `${instruction}\n\n${clipped}` }],
            temperature: 0.3,
            search: false,
            fetchImpl,
          });
          logAi({
            provider: "gemini",
            model: result.model,
            fallback: result.fallback,
            search: false,
            searchSource: "none",
            keyIndex: result.keyIndex,
          });
          return result.text;
        }
        return openaiGenerate({
          provider,
          apiKey: key,
          model: config.aiModel,
          maxOutputTokens: Math.min(cap, 500),
          temperature: 0.3,
          fetchImpl,
          messages: [{ role: "user", content: `${instruction}\n\n${clipped}` }],
        });
      }
      const result = await geminiWithFallback({
        config,
        selected: config.aiVisionModel,
        system: "สรุปเอกสารภาษาไทยให้สั้น",
        parts: [
          { text: instruction },
          { inlineData: { mimeType: "application/pdf", data: Buffer.from(pdfBytes ?? new Uint8Array()).toString("base64") } },
        ],
        temperature: 0.3,
        search: false,
        fetchImpl,
      });
      logAi({
        provider: "gemini",
        model: result.model,
        fallback: result.fallback,
        search: false,
        searchSource: "none",
        keyIndex: result.keyIndex,
      });
      return result.text;
    },
  };
}

export type { WebSource };
