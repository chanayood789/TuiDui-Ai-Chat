import { describe, expect, it } from "vitest";
import { handleCronRequest } from "@/src/http/cron";
import { bkkDateTime } from "@/src/time/bangkok";
import { createTestDeps, plain } from "./helpers";

async function cron(ctx: ReturnType<typeof createTestDeps>, kind: "reminders" | "morning", authorization: string | null) {
  return handleCronRequest({
    authorization,
    cronSecretHeader: null,
    kind,
    deps: ctx.deps,
  });
}

describe("cron auth and idempotency", () => {
  it("rejects missing, wrong, and empty secrets", async () => {
    const ctx = createTestDeps();
    expect((await cron(ctx, "reminders", null)).status).toBe(401);
    expect((await cron(ctx, "reminders", "Bearer wrong")).status).toBe(401);
    ctx.deps.config.cronSecret = "";
    expect((await cron(ctx, "morning", "Bearer test-secret")).status).toBe(401);
  });

  it("accepts the bearer token and an x-cron-secret header", async () => {
    const ctx = createTestDeps(bkkDateTime(2026, 4, 8, 8, 5));
    const bearer = await cron(ctx, "morning", "Bearer test-secret");
    expect(bearer.status).toBe(200);
    const header = await handleCronRequest({
      authorization: null,
      cronSecretHeader: "test-secret",
      kind: "reminders",
      deps: ctx.deps,
    });
    expect(header.status).toBe(200);
    expect(header.body.ok).toBe(true);
  });

  it("sends each due reminder only once", async () => {
    const now = bkkDateTime(2026, 4, 8, 10, 0);
    const ctx = createTestDeps(now);
    await ctx.repo.addReminder({
      lineUserId: "U1",
      text: "จ่ายค่าไฟ",
      nextFireAt: new Date(now.getTime() - 1000),
      recurrence: null,
      hour: 9,
      minute: 0,
      weekday: null,
      dayOfMonth: null,
      urgent: false,
    });
    const first = await cron(ctx, "reminders", "Bearer test-secret");
    const second = await cron(ctx, "reminders", "Bearer test-secret");
    expect(first.body).toMatchObject({ ok: true, sent: 1, failed: 0 });
    expect(second.body).toMatchObject({ ok: true, sent: 0, skipped: 0, failed: 0 });
    expect(ctx.line.pushed).toHaveLength(1);
    expect(plain(ctx.line.pushed[0]?.messages ?? [])).toContain("จ่ายค่าไฟ");
  });

  it("sends the morning summary once, only after the user's time", async () => {
    const ctx = createTestDeps(bkkDateTime(2026, 4, 8, 8, 5));
    await ctx.repo.ensureUser("early", { morningSummaryTime: "08:00" });
    await ctx.repo.ensureUser("later", { morningSummaryTime: "09:00" });
    await ctx.repo.ensureUser("off", { morningSummaryTime: "08:00" });
    await ctx.repo.setMorning("off", { enabled: false });
    await ctx.repo.addReminder({
      lineUserId: "early",
      text: "ประชุมเช้า",
      nextFireAt: bkkDateTime(2026, 4, 8, 11, 0),
      recurrence: null,
      hour: 11,
      minute: 0,
      weekday: null,
      dayOfMonth: null,
      urgent: false,
    });

    const first = await cron(ctx, "morning", "Bearer test-secret");
    const second = await cron(ctx, "morning", "Bearer test-secret");
    expect(first.body).toMatchObject({ ok: true, sent: 1, failed: 0 });
    expect(second.body).toMatchObject({ ok: true, sent: 0, failed: 0 });
    expect(ctx.line.pushed.map((push) => push.to)).toEqual(["early"]);

    ctx.setNow(bkkDateTime(2026, 4, 8, 9, 1));
    const later = await cron(ctx, "morning", "Bearer test-secret");
    expect(later.body).toMatchObject({ ok: true, sent: 1, failed: 0 });
    expect(ctx.line.pushed.map((push) => push.to)).toEqual(["early", "later"]);
  });

  it("returns a failing HTTP status when a reminder cannot be delivered", async () => {
    const now = bkkDateTime(2026, 4, 8, 10, 0);
    const ctx = createTestDeps(now);
    await ctx.repo.addReminder({
      lineUserId: "U1",
      text: "ทดสอบส่งไม่สำเร็จ",
      nextFireAt: new Date(now.getTime() - 1000),
      recurrence: null,
      hour: 9,
      minute: 0,
      weekday: null,
      dayOfMonth: null,
      urgent: false,
    });
    ctx.line.pushWithRetryKey = async () => { throw new Error("LINE unavailable"); };

    const response = await cron(ctx, "reminders", "Bearer test-secret");
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ ok: false, sent: 0, failed: 1 });
  });

  it("returns a failing HTTP status when a morning summary cannot be delivered", async () => {
    const ctx = createTestDeps(bkkDateTime(2026, 4, 8, 8, 5));
    await ctx.repo.ensureUser("early", { morningSummaryTime: "08:00" });
    ctx.line.push = async () => { throw new Error("LINE unavailable"); };

    const response = await cron(ctx, "morning", "Bearer test-secret");
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ ok: false, sent: 0, failed: 1 });
  });
});
