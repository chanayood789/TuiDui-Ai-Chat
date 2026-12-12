import type { AppConfig, AiProviderName } from "@/src/config";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AiClient {
  readonly enabled: boolean;
  readonly provider: AiProviderName | "none";
  chat(input: { system: string; history: ChatTurn[]; user: string }): Promise<string>;
  describeImage(input: { mimeType: string; bytes: Uint8Array }): Promise<string>;
  summarizeDocument(input: { filename: string; text: string; pdfBytes?: Uint8Array }): Promise<string>;
}

export const MIN_EXTRACTED_TEXT = 40;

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
  return config.geminiApiKey;
}

async function readError(response: Response): Promise<string> {
  const body = await response.text();
  return body.slice(0, 300);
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

async function geminiGenerate(input: {
  apiKey: string;
  model: string;
  system: string;
  parts: unknown[];
  maxOutputTokens: number;
  temperature: number;
  fetchImpl: typeof fetch;
}): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent`;
  const build = (thinking: boolean) => ({
    systemInstruction: { parts: [{ text: input.system }] },
    contents: [{ role: "user", parts: input.parts }],
    generationConfig: {
      maxOutputTokens: input.maxOutputTokens,
      temperature: input.temperature,
      ...(thinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  });

  const send = async (body: unknown) =>
    input.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": input.apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });

  let response = await send(build(true));
  if (response.status === 400) response = await send(build(false));
  if (!response.ok) throw new Error(`Gemini ${response.status}: ${await readError(response)}`);
  const text = geminiPartsText(await response.json());
  if (!text) throw new Error("Gemini returned an empty response");
  return text;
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
  const response = await input.fetchImpl(url, {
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
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`${input.provider} ${response.status}: ${await readError(response)}`);
  const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = payload.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new Error(`${input.provider} returned an empty response`);
  return text;
}

export function createAiClient(config: AppConfig, fetchImpl: typeof fetch = fetch): AiClient {
  const key = providerKey(config);
  if (!key) return disabled();
  const provider = config.aiProvider;
  const cap = config.aiMaxOutputTokens;

  const chat = async (input: { system: string; history: ChatTurn[]; user: string }): Promise<string> => {
    if (provider === "gemini") {
      const parts = [
        ...input.history.flatMap((turn) => [
          { text: `${turn.role === "assistant" ? "ผู้ช่วย" : "ผู้ใช้"}: ${turn.content}` },
        ]),
        { text: input.user },
      ];
      return geminiGenerate({
        apiKey: key,
        model: config.aiModel,
        system: input.system,
        parts,
        maxOutputTokens: cap,
        temperature: 0.7,
        fetchImpl,
      });
    }
    return openaiGenerate({
      provider,
      apiKey: key,
      model: config.aiModel,
      maxOutputTokens: cap,
      temperature: 0.7,
      fetchImpl,
      messages: [
        { role: "system", content: input.system },
        ...input.history.map((turn) => ({ role: turn.role, content: turn.content })),
        { role: "user", content: input.user },
      ],
    });
  };

  return {
    enabled: true,
    provider,
    chat,
    async describeImage({ mimeType, bytes }) {
      const prompt = IMAGE_PROMPT;
      if (provider === "gemini") {
        return geminiGenerate({
          apiKey: key,
          model: config.aiVisionModel,
          system: "คุณคือตุ๋ยดุ้ย อ่านภาพแล้วสรุปเป็นภาษาไทยอย่างสั้น",
          parts: [{ text: prompt }, { inlineData: { mimeType, data: Buffer.from(bytes).toString("base64") } }],
          maxOutputTokens: Math.min(cap, 500),
          temperature: 0.3,
          fetchImpl,
        });
      }
      const dataUrl = `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;
      return openaiGenerate({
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
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      });
    },
    async summarizeDocument({ filename, text, pdfBytes }) {
      const mode = summaryMode(text, Boolean(pdfBytes?.byteLength), provider);
      if (mode === "none") throw new Error("UNREADABLE");
      const clipped = text.trim().slice(0, 12_000);
      const instruction = `${DOC_PROMPT}\nชื่อไฟล์: ${filename}`;
      if (mode === "text") {
        if (provider === "gemini") {
          return geminiGenerate({
            apiKey: key,
            model: config.aiModel,
            system: "สรุปเอกสารภาษาไทยให้สั้น",
            parts: [{ text: `${instruction}\n\n${clipped}` }],
            maxOutputTokens: Math.min(cap, 500),
            temperature: 0.3,
            fetchImpl,
          });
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
      return geminiGenerate({
        apiKey: key,
        model: config.aiVisionModel,
        system: "สรุปเอกสารภาษาไทยให้สั้น",
        parts: [
          { text: instruction },
          { inlineData: { mimeType: "application/pdf", data: Buffer.from(pdfBytes ?? new Uint8Array()).toString("base64") } },
        ],
        maxOutputTokens: Math.min(cap, 500),
        temperature: 0.3,
        fetchImpl,
      });
    },
  };
}
