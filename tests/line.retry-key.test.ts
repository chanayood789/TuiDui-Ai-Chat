import { describe, expect, it } from "vitest";
import { createLineGateway } from "@/src/line/client";
import { textMessage } from "@/src/line/messages";

describe("LINE push retry keys", () => {
  it("sends the retry key header and treats an already-accepted 409 as success", async () => {
    let request: RequestInit | undefined;
    const line = createLineGateway("channel-token", {
      fetchImpl: async (_input, init) => {
        request = init;
        return new Response(JSON.stringify({ message: "The retry key is already accepted" }), { status: 409 });
      },
    });
    await expect(line.pushWithRetryKey!("U1", [textMessage("เตือน")], "123e4567-e89b-12d3-a456-426614174000")).resolves.toBeUndefined();
    const headers = new Headers(request?.headers);
    expect(headers.get("X-Line-Retry-Key")).toBe("123e4567-e89b-12d3-a456-426614174000");
    expect(JSON.parse(String(request?.body))).toMatchObject({ to: "U1", messages: [{ type: "text", text: "เตือน" }] });
  });

  it("surfaces retryable server failures to the reminder worker", async () => {
    const line = createLineGateway("channel-token", {
      fetchImpl: async () => new Response(JSON.stringify({ message: "temporary failure" }), { status: 500 }),
    });
    await expect(line.pushWithRetryKey!("U1", [textMessage("เตือน")], "123e4567-e89b-12d3-a456-426614174000"))
      .rejects.toThrow("LINE push failed: HTTP 500");
  });
});
