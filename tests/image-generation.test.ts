import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateAndStoreImage, generateImage } from "@/src/image-generation/client";

const config = {
  imageWorkerUrl: "https://tuidui-image-worker.example.workers.dev/v1/image",
  imageWorkerSecret: "x".repeat(40),
};

describe("Cloudflare image worker client", () => {
  it("sends an HMAC-signed request and accepts only image bytes", async () => {
    let received: RequestInit | undefined;
    const fetchImpl: typeof fetch = async (_input, init) => {
      received = init;
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { "content-type": "image/png" },
      });
    };
    const bytes = await generateImage(config, { prompt: "a blue cat" }, fetchImpl);
    expect([...bytes]).toEqual([1, 2, 3]);
    expect(received?.method).toBe("POST");
    const headers = new Headers(received?.headers);
    const timestamp = headers.get("x-tuidui-timestamp") ?? "";
    const signature = headers.get("x-tuidui-signature") ?? "";
    const expected = createHmac("sha256", config.imageWorkerSecret)
      .update(timestamp + "." + String(received?.body))
      .digest("hex");
    expect(signature).toBe(expected);
  });

  it("rejects an unconfigured worker before making a request", async () => {
    await expect(generateImage({ imageWorkerUrl: "", imageWorkerSecret: "" }, { prompt: "a blue cat" }))
      .rejects.toThrow("not configured");
  });

  it("rejects insecure worker URLs", async () => {
    await expect(generateImage(
      { ...config, imageWorkerUrl: "http://example.com/image" },
      { prompt: "a blue cat" },
      async () => new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } }),
    )).rejects.toThrow("HTTPS");
  });

  it("stores the generated image through the existing file store", async () => {
    let saved: { userId: string; filename: string; contentType: string; bytes: Uint8Array } | undefined;
    const files = {
      async save(input: { userId: string; filename: string; contentType: string; bytes: Uint8Array }) {
        saved = input;
        return { stored: true, url: "https://files.example/image.png", pathname: "tuidui/U1/image.png" };
      },
      async remove() { return true; },
    };
    const url = await generateAndStoreImage(config, files, { userId: "U1", prompt: "a blue cat" }, async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }));
    expect(url).toBe("https://files.example/image.png");
    expect(saved?.userId).toBe("U1");
    expect(saved?.contentType).toBe("image/png");
  });
});
