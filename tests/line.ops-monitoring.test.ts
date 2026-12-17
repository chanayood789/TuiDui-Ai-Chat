import { afterEach, describe, expect, it, vi } from "vitest";
import { createLineGateway } from "@/src/line/client";
import { textMessage } from "@/src/line/messages";
import { recordOpsEvent } from "@/src/ops/monitor";

vi.mock("@/src/ops/monitor", () => ({
  recordOpsEvent: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("LINE API operations telemetry", () => {
  it("records retry-key 409 as accepted success without storing recipient, retry key or message", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://telemetry-test");
    const line = createLineGateway("line-private-token", {
      fetchImpl: async () => new Response("already accepted", { status: 409 }),
    });

    await expect(line.pushWithRetryKey!("U-private", [textMessage("private reminder")], "retry-key-private"))
      .resolves.toBeUndefined();

    expect(recordOpsEvent).toHaveBeenCalledWith({
      kind: "line:request",
      status: "ok",
      details: expect.objectContaining({
        action: "pushWithRetryKey",
        latencyMs: expect.any(Number),
      }),
    });
    const recorded = JSON.stringify(vi.mocked(recordOpsEvent).mock.calls);
    expect(recorded).not.toContain("U-private");
    expect(recorded).not.toContain("retry-key-private");
    expect(recorded).not.toContain("private reminder");
    expect(recorded).not.toContain("line-private-token");
  });

  it("records a LINE push server error as degraded and keeps the worker error", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://telemetry-test");
    const line = createLineGateway("line-private-token", {
      fetchImpl: async () => new Response("sensitive upstream body", { status: 503 }),
    });

    await expect(line.pushWithRetryKey!("U1", [textMessage("hello")], "retry-key"))
      .rejects.toThrow("LINE push failed: HTTP 503");

    expect(recordOpsEvent).toHaveBeenCalledWith({
      kind: "line:request",
      status: "degraded",
      details: expect.objectContaining({
        action: "pushWithRetryKey",
        statusCode: 503,
        latencyMs: expect.any(Number),
      }),
    });
    const recorded = JSON.stringify(vi.mocked(recordOpsEvent).mock.calls);
    expect(recorded).not.toContain("sensitive upstream body");
    expect(recorded).not.toContain("line-private-token");
  });

  it("records non-throwing mark-as-read HTTP failures without recording the read token", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://telemetry-test");
    const line = createLineGateway("line-private-token", {
      fetchImpl: async () => new Response("bad request", { status: 400 }),
    });

    await expect(line.markAsRead("private-read-token")).resolves.toBeUndefined();

    expect(recordOpsEvent).toHaveBeenCalledWith({
      kind: "line:request",
      status: "failed",
      details: expect.objectContaining({
        action: "markAsRead",
        statusCode: 400,
        latencyMs: expect.any(Number),
      }),
    });
    const recorded = JSON.stringify(vi.mocked(recordOpsEvent).mock.calls);
    expect(recorded).not.toContain("private-read-token");
    expect(recorded).not.toContain("line-private-token");
  });

  it("does not persist telemetry without a database connection", async () => {
    const line = createLineGateway("line-private-token", {
      fetchImpl: async () => new Response(null, { status: 200 }),
    });

    await line.markAsRead("read-token");
    expect(recordOpsEvent).not.toHaveBeenCalled();
  });
});
