import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "@/src/config";
import { createLineGateway, DEFAULT_LOADING_SECONDS } from "@/src/line/client";
import { textMessage, wipeConfirmMessage } from "@/src/line/messages";
import {
  QUICK_REPLY_ITEM_LIMIT,
  QUICK_REPLY_LABEL_LIMIT,
  attachDefaultQuickReply,
  defaultQuickReplyItems,
} from "@/src/line/quick-reply";
import type { LineFlexMessage, LineMessage } from "@/src/line/types";

const MARK_AS_READ_URL = "https://api.line.me/v2/bot/chat/markAsRead";
const LOADING_URL = "https://api.line.me/v2/bot/chat/loading/start";
const CHANNEL_TOKEN = "line-channel-token";
const READ_TOKEN = "super-secret-read-token";

interface CapturedCall {
  url: string;
  method: string;
  authorization: string | null;
  contentType: string | null;
  body: unknown;
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function recordedFetch(respond?: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: CapturedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    const raw = typeof init?.body === "string" ? init.body : "";
    calls.push({
      url: requestUrl(input),
      method: init?.method ?? "GET",
      authorization: headers.get("authorization"),
      contentType: headers.get("content-type"),
      body: raw ? (JSON.parse(raw) as unknown) : null,
    });
    if (respond) return respond(requestUrl(input), init);
    return new Response("{}", { status: 200 });
  };
  return { calls, fetchImpl };
}

function flex(altText = "การ์ด"): LineFlexMessage {
  return {
    type: "flex",
    altText,
    contents: {
      type: "bubble",
      body: { type: "box", layout: "vertical", contents: [{ type: "text", text: "สวัสดีค่ะ" }] },
    },
  };
}

function warnSpy() {
  return vi.spyOn(console, "warn").mockImplementation(() => {});
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("markAsRead", () => {
  it("posts the read token with the channel bearer token", async () => {
    const { calls, fetchImpl } = recordedFetch();
    const line = createLineGateway(`  ${CHANNEL_TOKEN}`.trim(), { fetchImpl });
    await line.markAsRead(`  ${READ_TOKEN}  `);
    expect(calls).toEqual([
      {
        url: MARK_AS_READ_URL,
        method: "POST",
        authorization: `Bearer ${CHANNEL_TOKEN}`,
        contentType: "application/json",
        body: { markAsReadToken: READ_TOKEN },
      },
    ]);
  });

  it("treats HTTP 200 as success and does not log", async () => {
    const warn = warnSpy();
    const { calls, fetchImpl } = recordedFetch(() => new Response(null, { status: 200 }));
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl });
    await expect(line.markAsRead(READ_TOKEN)).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("logs an HTTP failure without throwing or echoing the token", async () => {
    const warn = warnSpy();
    const { fetchImpl } = recordedFetch(
      () => new Response(JSON.stringify({ message: "bad", markAsReadToken: READ_TOKEN }), { status: 400 }),
    );
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl });
    await expect(line.markAsRead(READ_TOKEN)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("markAsRead");
    expect(logged).toContain("400");
    expect(logged).not.toContain(READ_TOKEN);
    expect(logged).not.toContain(CHANNEL_TOKEN);
  });

  it("still resolves when the response body cannot be read", async () => {
    const warn = warnSpy();
    const { fetchImpl } = recordedFetch(() => {
      const response = new Response("nope", { status: 401 });
      response.arrayBuffer = () => Promise.reject(new Error("body exploded"));
      return response;
    });
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl });
    await expect(line.markAsRead(READ_TOKEN)).resolves.toBeUndefined();
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("HTTP 401");
    expect(logged).not.toContain("body exploded");
    expect(logged).not.toContain(READ_TOKEN);
  });

  it("logs a network error and still resolves", async () => {
    const warn = warnSpy();
    const { fetchImpl } = recordedFetch(() => {
      throw new Error("network down");
    });
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl });
    await expect(line.markAsRead(READ_TOKEN)).resolves.toBeUndefined();
    expect(JSON.stringify(warn.mock.calls)).toContain("network down");
    expect(JSON.stringify(warn.mock.calls)).not.toContain(READ_TOKEN);
  });

  it("aborts a hung request and still resolves", async () => {
    const warn = warnSpy();
    let started = 0;
    const fetchImpl: typeof fetch = (_input, init) => {
      started += 1;
      return new Promise((_resolve, reject) => {
        const abort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
        if (init?.signal?.aborted) {
          abort();
          return;
        }
        init?.signal?.addEventListener("abort", abort, { once: true });
      });
    };
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl, timeoutMs: 40 });
    const startedAt = Date.now();
    await expect(line.markAsRead(READ_TOKEN)).resolves.toBeUndefined();
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(started).toBe(1);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("markAsRead");
    expect(logged).not.toContain(READ_TOKEN);
    expect(logged).not.toContain(CHANNEL_TOKEN);
  });

  it("skips the request when the channel token or read token is missing", async () => {
    const warn = warnSpy();
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      seen.push(String(input));
      return new Response("{}", { status: 200 });
    };
    await expect(createLineGateway("", { fetchImpl }).markAsRead(READ_TOKEN)).resolves.toBeUndefined();
    await expect(createLineGateway(CHANNEL_TOKEN, { fetchImpl }).markAsRead("   ")).resolves.toBeUndefined();
    expect(seen).toEqual([]);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("channel access token is not set");
    expect(logged).toContain("markAsReadToken is empty");
    expect(logged).not.toContain(READ_TOKEN);
  });
});

describe("startLoadingAnimation", () => {
  it("posts chatId and a 20 second loading window", async () => {
    const warn = warnSpy();
    const { calls, fetchImpl } = recordedFetch(() => new Response(null, { status: 202 }));
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl });
    await expect(line.startLoadingAnimation("  U123  ")).resolves.toBeUndefined();
    expect(calls).toEqual([
      {
        url: LOADING_URL,
        method: "POST",
        authorization: `Bearer ${CHANNEL_TOKEN}`,
        contentType: "application/json",
        body: { chatId: "U123", loadingSeconds: DEFAULT_LOADING_SECONDS },
      },
    ]);
    expect(DEFAULT_LOADING_SECONDS).toBe(20);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 20],
    [20, 20],
    [5, 5],
    [15, 15],
    [60, 60],
    [7, 20],
    [4, 20],
    [0, 20],
    [65, 20],
    [-5, 20],
    [1.5, 20],
    [Number.NaN, 20],
  ])("sends loadingSeconds %s as %s", async (input, expected) => {
    const { calls, fetchImpl } = recordedFetch();
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl });
    await line.startLoadingAnimation("U1", input);
    expect(calls[0]?.body).toEqual({ chatId: "U1", loadingSeconds: expected });
  });

  it("logs an HTTP failure without throwing or echoing the chat id in the warning", async () => {
    const warn = warnSpy();
    const { fetchImpl } = recordedFetch(() => new Response("no", { status: 400 }));
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl });
    await expect(line.startLoadingAnimation("U-secret")).resolves.toBeUndefined();
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("startLoadingAnimation");
    expect(logged).toContain("400");
    expect(logged).not.toContain("U-secret");
    expect(logged).not.toContain(CHANNEL_TOKEN);
  });

  it("logs a network error and still resolves", async () => {
    const warn = warnSpy();
    const { fetchImpl } = recordedFetch(() => {
      throw new Error("loading unreachable");
    });
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl });
    await expect(line.startLoadingAnimation("U1")).resolves.toBeUndefined();
    expect(JSON.stringify(warn.mock.calls)).toContain("loading unreachable");
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CHANNEL_TOKEN);
  });

  it("aborts a hung loading request and still resolves", async () => {
    const warn = warnSpy();
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        const abort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
        init?.signal?.addEventListener("abort", abort, { once: true });
      });
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl, timeoutMs: 30 });
    const startedAt = Date.now();
    await expect(line.startLoadingAnimation("U1")).resolves.toBeUndefined();
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(JSON.stringify(warn.mock.calls)).toContain("startLoadingAnimation");
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CHANNEL_TOKEN);
  });

  it("skips the request when the channel token or chat id is missing", async () => {
    const warn = warnSpy();
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      seen.push(String(input));
      return new Response(null, { status: 202 });
    };
    await expect(createLineGateway("", { fetchImpl }).startLoadingAnimation("U1")).resolves.toBeUndefined();
    await expect(createLineGateway(CHANNEL_TOKEN, { fetchImpl }).startLoadingAnimation("   ")).resolves.toBeUndefined();
    expect(seen).toEqual([]);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("channel access token is not set");
    expect(logged).toContain("chatId is empty");
  });

  it("keeps going when markAsRead fails and loading succeeds in parallel", async () => {
    const warn = warnSpy();
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = requestUrl(input);
      urls.push(url);
      if (url === MARK_AS_READ_URL) throw new Error("read down");
      return new Response(null, { status: 202 });
    };
    const line = createLineGateway(CHANNEL_TOKEN, { fetchImpl });
    await expect(Promise.all([line.markAsRead(READ_TOKEN), line.startLoadingAnimation("U1")])).resolves.toEqual([
      undefined,
      undefined,
    ]);
    expect(urls).toEqual([MARK_AS_READ_URL, LOADING_URL]);
    expect(JSON.stringify(warn.mock.calls)).toContain("read down");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("startLoadingAnimation failed");
  });
});

describe("default quick reply", () => {
  const labels = ["ตั้งเตือน", "ส่งรูปให้จำ", "ถ่ายรูป", "การเตือนของฉัน", "ค้นหา"];

  it("builds the five LINE actions with labels that fit the quick reply limit", () => {
    const items = defaultQuickReplyItems("https://tuidui.example");
    expect(items).toHaveLength(5);
    expect(items.length).toBeLessThanOrEqual(QUICK_REPLY_ITEM_LIMIT);
    expect(items.map((item) => item.type)).toEqual(["action", "action", "action", "action", "action"]);
    expect(items.map((item) => item.action)).toEqual([
      { type: "message", label: "ตั้งเตือน", text: "ตั้งเตือน" },
      { type: "cameraRoll", label: "ส่งรูปให้จำ" },
      { type: "camera", label: "ถ่ายรูป" },
      { type: "message", label: "การเตือนของฉัน", text: "มีเตือนอะไรบ้าง" },
      { type: "message", label: "ค้นหา", text: "ค้นหา" },
    ]);
    for (const item of items) {
      expect(item.action.label.length).toBeGreaterThan(0);
      expect(item.action.label.length).toBeLessThanOrEqual(QUICK_REPLY_LABEL_LIMIT);
    }
    expect(items.map((item) => item.action.label)).toEqual(labels);
    expect(items.map((item) => item.imageUrl)).toEqual([
      "https://tuidui.example/icons/qr-remind.png",
      "https://tuidui.example/icons/qr-gallery.png",
      "https://tuidui.example/icons/qr-camera.png",
      "https://tuidui.example/icons/qr-list.png",
      "https://tuidui.example/icons/qr-search.png",
    ]);
  });

  it("returns fresh items so a caller cannot change the next reply", () => {
    const first = defaultQuickReplyItems("https://a.example");
    first[0]!.imageUrl = "https://evil.example/hacked.png";
    if (first[0]!.action.type === "message") first[0]!.action.label = "แฮก";
    const second = defaultQuickReplyItems("https://a.example");
    expect(second[0]?.imageUrl).toBe("https://a.example/icons/qr-remind.png");
    expect(second[0]?.action).toEqual({ type: "message", label: "ตั้งเตือน", text: "ตั้งเตือน" });
  });

  it("omits icon URLs unless the public base URL is https", () => {
    for (const base of ["", "   ", "https://", "https:///", "HTTPS://example.com", "http://localhost:3000", "http://localhost:3000/"]) {
      const items = defaultQuickReplyItems(base);
      expect(items.every((item) => !("imageUrl" in item))).toBe(true);
    }
    expect(defaultQuickReplyItems(null).every((item) => !("imageUrl" in item))).toBe(true);
    expect(defaultQuickReplyItems(undefined).every((item) => !("imageUrl" in item))).toBe(true);
  });

  it("strips extra slashes and skips icons when any URL would exceed LINE's limit", () => {
    const items = defaultQuickReplyItems("https://tuidui.example///");
    expect(items[4]?.imageUrl).toBe("https://tuidui.example/icons/qr-search.png");

    const okOrigin = `https://${"a".repeat(1971)}`;
    expect(okOrigin.length + "/icons/qr-gallery.png".length).toBe(2000);
    expect(defaultQuickReplyItems(okOrigin).every((item) => item.imageUrl?.startsWith(okOrigin))).toBe(true);

    const longOrigin = `https://${"a".repeat(1972)}`;
    expect(defaultQuickReplyItems(longOrigin).every((item) => !("imageUrl" in item))).toBe(true);
  });

  it("uses the same public base URL the app already resolves", () => {
    const production = loadConfig({ VERCEL_PROJECT_PRODUCTION_URL: "tuidui.example" });
    expect(defaultQuickReplyItems(production.appBaseUrl)[0]?.imageUrl).toBe("https://tuidui.example/icons/qr-remind.png");

    const explicit = loadConfig({ NEXT_PUBLIC_APP_URL: "https://next.example/" });
    expect(defaultQuickReplyItems(explicit.appBaseUrl)[2]?.imageUrl).toBe("https://next.example/icons/qr-camera.png");

    const preferred = loadConfig({
      APP_BASE_URL: "https://app.example",
      VERCEL_PROJECT_PRODUCTION_URL: "ignored.example",
    });
    expect(defaultQuickReplyItems(preferred.appBaseUrl)[3]?.imageUrl).toBe("https://app.example/icons/qr-list.png");

    const local = loadConfig({ APP_BASE_URL: "http://127.0.0.1:3000/" });
    expect(defaultQuickReplyItems(local.appBaseUrl).every((item) => !("imageUrl" in item))).toBe(true);
  });

  it("decorates only the last message and leaves caller objects alone", () => {
    const menu = textMessage("ตั้งเตือนได้เลยค่ะ", [
      { label: "ดูวันนี้", text: "เปิดหน้าวันนี้" },
      { label: "วิธีใช้", text: "วิธีใช้" },
    ]);
    const card = flex("เปิดแอป");
    const messages: LineMessage[] = [menu, card];
    const snapshot = structuredClone(messages);
    const result = attachDefaultQuickReply(messages, "https://tuidui.example/");
    expect(messages).toEqual(snapshot);
    expect(result[0]).toBe(menu);
    expect(result[1]).not.toBe(card);
    expect(result[1]).toMatchObject({ type: "flex", altText: "เปิดแอป" });
    if (result[1]?.type === "flex") {
      expect(result[1].contents).toBe(card.contents);
      expect(result[1].quickReply?.items).toHaveLength(5);
      expect(result[1].quickReply?.items[1]?.imageUrl).toBe("https://tuidui.example/icons/qr-gallery.png");
    }

    const customLast = attachDefaultQuickReply([card, menu], "https://tuidui.example");
    expect(customLast[1]).toBe(menu);
    expect(customLast[1]?.quickReply).toBe(menu.quickReply);
    expect(menu.quickReply?.items).toHaveLength(2);
  });

  it("keeps an explicit quick reply, including an empty one, and copies template messages", () => {
    const empty = { type: "text" as const, text: "ว่าง", quickReply: { items: [] } };
    expect(attachDefaultQuickReply([empty], "https://tuidui.example")[0]).toBe(empty);

    const confirm = wipeConfirmMessage();
    expect(confirm.type).toBe("template");
    if (confirm.type !== "template") return;
    const result = attachDefaultQuickReply([confirm], "http://localhost:3000");
    const decorated = result[0];
    expect(confirm.quickReply).toBeUndefined();
    expect(decorated).not.toBe(confirm);
    expect(decorated?.type).toBe("template");
    if (decorated?.type !== "template") return;
    expect(decorated.template).toBe(confirm.template);
    expect(decorated.quickReply?.items.every((item) => !("imageUrl" in item))).toBe(true);
    expect(attachDefaultQuickReply([], "https://tuidui.example")).toEqual([]);
  });

  it("ships five 96×96 circular PNG icons", () => {
    for (const name of ["qr-remind.png", "qr-gallery.png", "qr-camera.png", "qr-list.png", "qr-search.png"]) {
      const png = readFileSync(new URL(`../public/icons/${name}`, import.meta.url));
      expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(png.readUInt32BE(16)).toBe(96);
      expect(png.readUInt32BE(20)).toBe(96);
      expect(png[24]).toBe(8);
      expect(png[25]).toBe(6);
      expect(png.byteLength).toBeGreaterThan(400);
    }
  });
});

describe("replyMessage quick reply", () => {
  function stubLineFetch() {
    const calls: CapturedCall[] = [];
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const raw = typeof init?.body === "string" ? init.body : "";
      calls.push({
        url: requestUrl(input),
        method: init?.method ?? "GET",
        authorization: headers.get("authorization"),
        contentType: headers.get("content-type"),
        body: raw ? (JSON.parse(raw) as unknown) : null,
      });
      return new Response("{}", { status: 200 });
    }) as typeof fetch);
    return calls;
  }

  function replyPayload(calls: CapturedCall[]) {
    const call = calls.find((item) => item.url === "https://api.line.me/v2/bot/message/reply");
    expect(call?.method).toBe("POST");
    expect(call?.authorization).toBe(`Bearer ${CHANNEL_TOKEN}`);
    return call?.body as { replyToken: string; messages: Array<Record<string, unknown>> };
  }

  it("attaches the default bar to the last message and does not mutate the caller", async () => {
    const calls = stubLineFetch();
    const line = createLineGateway(CHANNEL_TOKEN, { appBaseUrl: "https://tuidui.example/" });
    const menu = textMessage("ตั้งเตือนได้เลยค่ะ", [{ label: "ดูวันนี้", text: "เปิดหน้าวันนี้" }]);
    const card = flex("เปิดแอป");
    const messages: LineMessage[] = [menu, card];
    Object.freeze(messages);
    const snapshot = structuredClone(messages);
    await line.reply("reply-token", messages);
    expect(messages).toEqual(snapshot);
    expect(menu.quickReply?.items).toHaveLength(1);
    expect(card.quickReply).toBeUndefined();

    const body = replyPayload(calls);
    expect(body.replyToken).toBe("reply-token");
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0]?.quickReply).toEqual(menu.quickReply);
    const items = (body.messages[1]?.quickReply as { items: Array<{ imageUrl?: string; action: { label: string } }> }).items;
    expect(items.map((item) => item.action.label)).toEqual(["ตั้งเตือน", "ส่งรูปให้จำ", "ถ่ายรูป", "การเตือนของฉัน", "ค้นหา"]);
    expect(items[0]?.imageUrl).toBe("https://tuidui.example/icons/qr-remind.png");
    expect(items[2]?.imageUrl).toBe("https://tuidui.example/icons/qr-camera.png");
    expect(body.messages[1]?.altText).toBe("เปิดแอป");
  });

  it("preserves a custom quick reply on the last message and omits icons for http", async () => {
    const calls = stubLineFetch();
    const line = createLineGateway(CHANNEL_TOKEN, { appBaseUrl: "http://localhost:3000" });
    const custom = textMessage("เลือกได้เลยค่ะ", [
      { label: "ข่าววันนี้", text: "ข่าววันนี้" },
      { label: "ราคาทอง", text: "ราคาทองวันนี้" },
    ]);
    const frozen: LineMessage = { ...custom };
    Object.freeze(frozen);
    const snapshot = structuredClone(frozen);
    await line.reply("reply-token", [frozen]);
    expect(frozen).toEqual(snapshot);
    const body = replyPayload(calls);
    expect(body.messages[0]?.quickReply).toEqual(snapshot.quickReply);
    expect(JSON.stringify(body.messages[0]?.quickReply)).not.toContain("imageUrl");
    expect(JSON.stringify(body.messages[0]?.quickReply)).not.toContain("ตั้งเตือน");
  });

  it("does not add a quick reply when pushing", async () => {
    const calls = stubLineFetch();
    const line = createLineGateway(CHANNEL_TOKEN, { appBaseUrl: "https://tuidui.example" });
    const notice = flex("แจ้งเตือน");
    const snapshot = structuredClone(notice);
    await line.push("U1", [notice]);
    expect(notice).toEqual(snapshot);
    const call = calls.find((item) => item.url === "https://api.line.me/v2/bot/message/push");
    const body = call?.body as { to: string; messages: Array<Record<string, unknown>> };
    expect(body.to).toBe("U1");
    expect(body.messages[0]?.quickReply).toBeUndefined();
    expect(body.messages[0]?.altText).toBe("แจ้งเตือน");
  });

  it("still throws when reply is attempted without a channel token", async () => {
    const line = createLineGateway("");
    await expect(line.reply("reply-token", [{ type: "text", text: "สวัสดีค่ะ" }])).rejects.toThrow(/LINE_CHANNEL_ACCESS_TOKEN/);
  });
});
