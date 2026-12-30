import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { MemoryRepository } from "@/src/db/memory";
import { ImageGenerationError, generateAndStoreImageDetailed } from "@/src/image-generation/client";
import { isContentFlaggedError } from "../cloudflare/image-worker/src/index";

const configuredWorker = {
  imageWorkerUrl: "https://tuidui-image-worker.example.workers.dev/v1/image",
  imageWorkerSecret: "0123456789abcdef0123456789abcdef",
};
const now = () => new Date("2026-12-24T10:00:00Z");

async function jpeg(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width, height, channels: 3, background: { r: 200, g: 150, b: 90 } } }).jpeg().toBuffer());
}

const files = {
  async save(input: { filename: string }) {
    return { stored: true, url: "https://files.example/" + input.filename, pathname: "p/" + input.filename };
  },
  async remove() { return true; },
} as any;

function respond(status: number, body: string): typeof fetch {
  return (async () => new Response(body, { status, headers: { "content-type": "application/json" } })) as typeof fetch;
}

function usage(repo: MemoryRepository, userId: string) {
  return {
    global: repo.imageQuotaUsage.get("2026-12-24:__global__")?.centiNeurons ?? 0,
    user: repo.imageQuotaUsage.get("2026-12-24:user:" + userId)?.centiNeurons ?? 0,
  };
}

async function runEdit(repo: MemoryRepository, fetchImpl: typeof fetch, userId = "U1") {
  return generateAndStoreImageDetailed(
    configuredWorker,
    files,
    repo,
    { userId, prompt: "change the person on the right", image: { bytes: await jpeg(1500, 1000), mimeType: "image/jpeg" } },
    { fetchImpl, now },
  );
}

async function failure(promise: Promise<unknown>): Promise<ImageGenerationError> {
  try {
    await promise;
  } catch (error) {
    return error as ImageGenerationError;
  }
  throw new Error("expected failure");
}

describe("image failure reasons", () => {
  it("tells a content-filter refusal apart and refunds the reservation", async () => {
    const repo = new MemoryRepository();
    const error = await failure(runEdit(repo, respond(422, JSON.stringify({ error: "content_flagged" }))));
    expect(error.code).toBe("content_flagged");
    expect(error.userMessage).toContain("ตัวกรองเนื้อหา");
    expect(error.userMessage).not.toContain("โควตา");
    expect(usage(repo, "U1")).toEqual({ global: 0, user: 0 });
  });

  it("reports a temporary Worker failure without blaming quota, and refunds", async () => {
    const repo = new MemoryRepository();
    const error = await failure(runEdit(repo, respond(502, JSON.stringify({ error: "image_inference_failed" }))));
    expect(error.code).toBe("worker_error");
    expect(error.userMessage).toContain("ขัดข้องชั่วคราว");
    expect(error.userMessage).not.toContain("โควตา");
    expect(usage(repo, "U1")).toEqual({ global: 0, user: 0 });
  });

  it("reports Worker rate limiting separately and refunds", async () => {
    const repo = new MemoryRepository();
    const error = await failure(runEdit(repo, respond(429, "rate limited")));
    expect(error.code).toBe("worker_busy");
    expect(usage(repo, "U1")).toEqual({ global: 0, user: 0 });
  });

  it("does not refund on timeout, because the model may have run", async () => {
    const repo = new MemoryRepository();
    const fetchImpl = (async () => {
      const err = new Error("aborted");
      err.name = "TimeoutError";
      throw err;
    }) as typeof fetch;
    const error = await failure(runEdit(repo, fetchImpl));
    expect(error.code).toBe("timeout");
    expect(usage(repo, "U1").user).toBeGreaterThan(0);
  });

  it("keeps the reservation for a successful edit and does not refund another user's usage", async () => {
    const repo = new MemoryRepository();
    const png = new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#fff" } }).png().toBuffer());
    await runEdit(repo, (async () => new Response(png, { headers: { "content-type": "image/png" } })) as typeof fetch, "U2");
    const before = usage(repo, "U2");
    expect(before.user).toBeGreaterThan(0);
    await failure(runEdit(repo, respond(502, JSON.stringify({ error: "image_inference_failed" })), "U1"));
    expect(usage(repo, "U2")).toEqual(before);
    expect(usage(repo, "U1").user).toBe(0);
    expect(usage(repo, "U1").global).toBe(before.global);
  });

  it("still works with an older repository that has no refund method", async () => {
    const repo = new MemoryRepository();
    const legacy = { reserveImageQuota: repo.reserveImageQuota.bind(repo) };
    const error = await failure(
      generateAndStoreImageDetailed(configuredWorker, files, legacy, { userId: "U1", prompt: "cat" }, { fetchImpl: respond(502, "{}"), now }),
    );
    expect(error.code).toBe("worker_error");
  });

  it("daily app quota message stays distinct", async () => {
    const repo = new MemoryRepository();
    const png = new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#fff" } }).png().toBuffer());
    const ok = (async () => new Response(png, { headers: { "content-type": "image/png" } })) as typeof fetch;
    for (let i = 0; i < 5; i++) await generateAndStoreImageDetailed(configuredWorker, files, repo, { userId: "U3", prompt: "cat" }, { fetchImpl: ok, now });
    const error = await failure(generateAndStoreImageDetailed(configuredWorker, files, repo, { userId: "U3", prompt: "cat" }, { fetchImpl: ok, now }));
    expect(error.code).toBe("user_cap");
    expect(error.userMessage).toContain("โควตา");
  });
});

describe("worker detects Cloudflare content-filter refusals", () => {
  it("recognises error 3030 and the flagged message", () => {
    expect(isContentFlaggedError(new Error("AiError: AiError: Your output has been flagged. Please choose another prompt / input image combination (abc)"))).toBe(true);
    expect(isContentFlaggedError(new Error("3030: blocked"))).toBe(true);
    expect(isContentFlaggedError(Object.assign(new Error("x"), { code: 3030 }))).toBe(true);
  });
  it("does not treat other failures as refusals", () => {
    expect(isContentFlaggedError(new Error("internal error"))).toBe(false);
    expect(isContentFlaggedError(new Error("request 130301 failed"))).toBe(false);
    expect(isContentFlaggedError(undefined)).toBe(false);
  });
});
