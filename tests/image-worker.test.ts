import { createHmac } from "node:crypto";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker, { resetReplayGuardForTests, type Env } from "@/cloudflare/image-worker/src/index";

const SECRET = "0123456789abcdef0123456789abcdef";
const URL_ENDPOINT = "https://tuidui-image-worker.example.workers.dev/v1/image";

function signRequest(body: string, options: {
  timestamp?: string;
  nonce?: string;
  secret?: string;
  contentType?: string;
  url?: string;
} = {}): Request {
  const timestamp = options.timestamp ?? String(Date.now());
  const nonce = options.nonce ?? "0123456789abcdef0123456789abcdef";
  const secret = options.secret ?? SECRET;
  const sig = createHmac("sha256", secret)
    .update(timestamp + "." + nonce + ".POST./v1/image." + body)
    .digest("hex");
  return new Request(options.url ?? URL_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": options.contentType ?? "application/json",
      "x-tuidui-timestamp": timestamp,
      "x-tuidui-nonce": nonce,
      "x-tuidui-signature": sig,
    },
    body,
  });
}

async function makePngBase64(width: number, height: number): Promise<string> {
  const buf = await sharp({
    create: { width, height, channels: 4, background: { r: 10, g: 100, b: 200, alpha: 1 } },
  }).png().toBuffer();
  return buf.toString("base64");
}

async function makeJpegBase64(width: number, height: number): Promise<string> {
  const buf = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 100, b: 10 } },
  }).jpeg().toBuffer();
  return buf.toString("base64");
}

function makeEnv(outputBase64: string): { env: Env; aiRun: ReturnType<typeof vi.fn> } {
  const aiRun = vi.fn(async () => ({ image: outputBase64 }));
  return {
    env: {
      IMAGE_WORKER_SECRET: SECRET,
      AI: { run: aiRun },
    },
    aiRun,
  };
}

describe("Cloudflare image worker security, replay, and image checks", () => {
  beforeEach(() => {
    resetReplayGuardForTests();
  });

  it("rejects missing or malformed auth headers BEFORE reading the request body", async () => {
    const { env, aiRun } = makeEnv(await makePngBase64(16, 16));
    let bodyRead = false;
    const throwingBody = new ReadableStream<Uint8Array>(
      {
        pull() {
          bodyRead = true;
          throw new Error("Body must not be read when auth headers are invalid");
        },
      },
      { highWaterMark: 0 },
    );
    const req = new Request(URL_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: throwingBody,
      // @ts-expect-error Node fetch requires duplex for streaming Request bodies
      duplex: "half",
    });
    const res = await worker.fetch(req, env);
    expect(res.status).toBe(401);
    expect(req.bodyUsed).toBe(false);
    expect(bodyRead).toBe(false);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it("rejects expired timestamps and bad signatures without calling AI", async () => {
    const { env, aiRun } = makeEnv(await makePngBase64(16, 16));
    const body = JSON.stringify({ prompt: "a cat" });

    const expired = signRequest(body, { timestamp: String(Date.now() - 45_000), nonce: "1111111111111111" });
    expect((await worker.fetch(expired, env)).status).toBe(401);

    const wrongSecret = signRequest(body, { secret: "ffffffffffffffffffffffffffffffff", nonce: "2222222222222222" });
    expect((await worker.fetch(wrongSecret, env)).status).toBe(401);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it("rejects oversized requests via Content-Length and via streaming cap before AI", async () => {
    const { env, aiRun } = makeEnv(await makePngBase64(16, 16));
    const timestamp = String(Date.now());
    const nonce = "3333333333333333";
    const dummySig = "a".repeat(64);

    // Declared Content-Length > 3MB
    const bigHeaderReq = new Request(URL_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(5_000_000),
        "x-tuidui-timestamp": timestamp,
        "x-tuidui-nonce": nonce,
        "x-tuidui-signature": dummySig,
      },
      body: "{}",
    });
    expect((await worker.fetch(bigHeaderReq, env)).status).toBe(413);

    // Streaming body exceeding 3MB without Content-Length
    let chunksPulled = 0;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(1_000_000));
        if (chunksPulled >= 10) controller.close();
      },
    });
    const streamReq = new Request(URL_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tuidui-timestamp": timestamp,
        "x-tuidui-nonce": "4444444444444444",
        "x-tuidui-signature": dummySig,
      },
      body: hugeStream,
      // @ts-expect-error Node fetch requires duplex for streaming Request bodies
      duplex: "half",
    });
    expect((await worker.fetch(streamReq, env)).status).toBe(413);
    expect(chunksPulled).toBeLessThanOrEqual(4);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it("blocks replayed signed requests with 409 without invoking AI again", async () => {
    const outJpeg = await makeJpegBase64(32, 32);
    const { env, aiRun } = makeEnv(outJpeg);
    const body = JSON.stringify({ prompt: "a blue cat" });
    const timestamp = String(Date.now());
    const nonce = "abcdef0123456789abcdef0123456789";

    const first = await worker.fetch(signRequest(body, { timestamp, nonce }), env);
    expect(first.status).toBe(200);
    // Real output type is detected as image/jpeg, not hardcoded image/png
    expect(first.headers.get("content-type")).toBe("image/jpeg");
    expect(aiRun).toHaveBeenCalledTimes(1);

    const replay = await worker.fetch(signRequest(body, { timestamp, nonce }), env);
    expect(replay.status).toBe(409);
    expect(await replay.json()).toEqual({ error: "replayed_request" });
    expect(aiRun).toHaveBeenCalledTimes(1);
  });

  it("rejects oversize (>= 512x512), GIF, and MIME-mismatched reference images before calling AI", async () => {
    const outPng = await makePngBase64(32, 32);
    const { env, aiRun } = makeEnv(outPng);

    // 512x512 PNG -> must be rejected (limit is strictly < 512x512)
    const oversizePng = await makePngBase64(512, 512);
    const res512 = await worker.fetch(
      signRequest(JSON.stringify({ prompt: "edit", imageBase64: oversizePng, mimeType: "image/png" }), {
        nonce: "5555555555555555",
      }),
      env,
    );
    expect(res512.status).toBe(400);
    expect(await res512.json()).toEqual({ error: "reference_image_too_large" });

    // 600x400 JPEG -> must be rejected
    const oversizeJpeg = await makeJpegBase64(600, 400);
    const resJpeg = await worker.fetch(
      signRequest(JSON.stringify({ prompt: "edit", imageBase64: oversizeJpeg, mimeType: "image/jpeg" }), {
        nonce: "6666666666666666",
      }),
      env,
    );
    expect(resJpeg.status).toBe(400);
    expect(await resJpeg.json()).toEqual({ error: "reference_image_too_large" });

    // GIF -> must be rejected honestly, never relabelled as image/jpeg
    const gifBuf = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
    }).gif().toBuffer();
    const resGif = await worker.fetch(
      signRequest(JSON.stringify({ prompt: "edit", imageBase64: gifBuf.toString("base64"), mimeType: "image/gif" }), {
        nonce: "7777777777777777",
      }),
      env,
    );
    expect(resGif.status).toBe(400);
    expect(await resGif.json()).toEqual({ error: "unsupported_image_type" });

    // MIME mismatch: PNG bytes labelled as image/jpeg
    const smallPng = await makePngBase64(256, 256);
    const resMismatch = await worker.fetch(
      signRequest(JSON.stringify({ prompt: "edit", imageBase64: smallPng, mimeType: "image/jpeg" }), {
        nonce: "8888888888888888",
      }),
      env,
    );
    expect(resMismatch.status).toBe(400);
    expect(await resMismatch.json()).toEqual({ error: "mime_type_mismatch" });
    expect(aiRun).not.toHaveBeenCalled();

    // Valid < 512x512 PNG succeeds
    const resOk = await worker.fetch(
      signRequest(JSON.stringify({ prompt: "edit", imageBase64: smallPng, mimeType: "image/png" }), {
        nonce: "9999999999999999",
      }),
      env,
    );
    expect(resOk.status).toBe(200);
    expect(resOk.headers.get("content-type")).toBe("image/png");
    expect(aiRun).toHaveBeenCalledTimes(1);
  });
});
