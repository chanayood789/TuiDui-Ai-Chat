import { describe, expect, it } from "vitest";
import { handlePostback, handleText } from "@/src/bot/handle";
import { runDueReminders } from "@/src/reminders/engine";
import { bkkDateTime } from "@/src/time/bangkok";
import { NOW, createTestDeps, plain } from "./helpers";

describe("reminder done and snooze flow", () => {
  it("sends a due reminder once, snoozes one hour, then closes it", async () => {
    const ctx = createTestDeps(NOW);
    await ctx.repo.ensureUser("U1", { morningSummaryTime: "08:00" });
    const reminder = await ctx.repo.addReminder({
      lineUserId: "U1",
      text: "กินยา",
      nextFireAt: new Date(NOW.getTime() - 60_000),
      recurrence: null,
      hour: 9,
      minute: 0,
      weekday: null,
      dayOfMonth: null,
      urgent: false,
    });

    const first = await runDueReminders({ repo: ctx.repo, line: ctx.line, now: ctx.deps.now() });
    const second = await runDueReminders({ repo: ctx.repo, line: ctx.line, now: ctx.deps.now() });
    expect(first).toEqual({ sent: 1, skipped: 0 });
    expect(second).toEqual({ sent: 0, skipped: 0 });
    expect(ctx.line.pushed).toHaveLength(1);
    const notice = ctx.line.pushed[0]?.messages[0];
    expect(notice?.type).toBe("flex");
    if (notice?.type !== "flex" || !notice.contents.footer) throw new Error("expected flex reminder");
    const actions = notice.contents.footer.contents.flatMap((item) => (item.type === "button" ? [item.action] : []));
    expect(actions.map((action) => action.label)).toEqual(["เรียบร้อย", "เลื่อน 1 ชม."]);
    expect(actions[0]).toMatchObject({ type: "postback", data: `a=done&id=${reminder.id}`, displayText: "เรียบร้อย" });
    expect(actions[1]).toMatchObject({ type: "postback", data: `a=snooze&id=${reminder.id}`, displayText: "เลื่อน 1 ชม." });
    const bodyText = notice.contents.body.contents.flatMap((item) => (item.type === "text" ? [item.text] : []));
    expect(bodyText).toContain("กินยา");
    expect(bodyText).toContain("⏰ วันนี้ 09:59 น.");

    const snoozed = await handlePostback("U1", `a=snooze&id=${reminder.id}`, ctx.deps);
    expect(plain(snoozed)).toContain("1 ชั่วโมง");
    const afterSnooze = await ctx.repo.getReminder(reminder.id);
    expect(afterSnooze?.snoozed).toBe(true);
    expect(afterSnooze?.nextFireAt?.toISOString()).toBe(new Date(NOW.getTime() + 60 * 60 * 1000).toISOString());

    await runDueReminders({ repo: ctx.repo, line: ctx.line, now: ctx.deps.now() });
    expect(ctx.line.pushed).toHaveLength(1);

    ctx.setNow(new Date(NOW.getTime() + 61 * 60 * 1000));
    await runDueReminders({ repo: ctx.repo, line: ctx.line, now: ctx.deps.now() });
    expect(ctx.line.pushed).toHaveLength(2);

    const done = await handlePostback("U1", `a=done&id=${reminder.id}`, ctx.deps);
    expect(plain(done)).toContain("เรียบร้อย");
    expect((await ctx.repo.getReminder(reminder.id))?.status).toBe("done");
    await runDueReminders({ repo: ctx.repo, line: ctx.line, now: ctx.deps.now() });
    expect(ctx.line.pushed).toHaveLength(2);
  });

  it("advances a daily reminder and does not re-send it", async () => {
    const ctx = createTestDeps(NOW);
    const reminder = await ctx.repo.addReminder({
      lineUserId: "U1",
      text: "ออกกำลังกาย",
      nextFireAt: bkkDateTime(2026, 4, 8, 9, 0),
      recurrence: "daily",
      hour: 9,
      minute: 0,
      weekday: null,
      dayOfMonth: null,
      urgent: false,
    });
    await runDueReminders({ repo: ctx.repo, line: ctx.line, now: NOW });
    await runDueReminders({ repo: ctx.repo, line: ctx.line, now: NOW });
    expect(ctx.line.pushed).toHaveLength(1);
    const updated = await ctx.repo.getReminder(reminder.id);
    expect(updated?.nextFireAt?.toISOString()).toBe(bkkDateTime(2026, 4, 9, 9, 0).toISOString());
    expect(updated?.status).toBe("active");
  });

  it("re-pings an urgent reminder every 15 minutes until the cap", async () => {
    const ctx = createTestDeps(NOW);
    const reminder = await ctx.repo.addReminder({
      lineUserId: "U1",
      text: "โทรหาแม่",
      nextFireAt: new Date(NOW.getTime() - 1000),
      recurrence: null,
      hour: 20,
      minute: 0,
      weekday: null,
      dayOfMonth: null,
      urgent: true,
    });
    await runDueReminders({ repo: ctx.repo, line: ctx.line, now: NOW });
    let current = await ctx.repo.getReminder(reminder.id);
    expect(current?.urgentRepings).toBe(1);
    expect(current?.nextFireAt?.toISOString()).toBe(new Date(NOW.getTime() + 15 * 60 * 1000).toISOString());

    await runDueReminders({ repo: ctx.repo, line: ctx.line, now: NOW });
    expect(ctx.line.pushed).toHaveLength(1);

    ctx.setNow(new Date(NOW.getTime() + 16 * 60 * 1000));
    await runDueReminders({ repo: ctx.repo, line: ctx.line, now: ctx.deps.now() });
    expect(ctx.line.pushed).toHaveLength(2);
  });

  it("creates, lists, edits, and cancels reminders in chat", async () => {
    const ctx = createTestDeps(NOW);
    const created = await handleText("U1", "เตือนฉันบ่ายสามไปรับลูก", ctx.deps);
    expect(plain(created)).toContain("ไปรับลูก");
    expect(plain(created)).toContain("15:00");

    const listed = await handleText("U1", "มีเตือนอะไรบ้าง", ctx.deps);
    expect(plain(listed)).toContain("ไปรับลูก");

    const edited = await handleText("U1", "เลื่อนเตือนไปรับลูกเป็นพรุ่งนี้บ่ายสอง", ctx.deps);
    expect(plain(edited)).toContain("09/04/2026");
    expect(plain(edited)).toContain("14:00");

    const cancelled = await handleText("U1", "ยกเลิกเตือนไปรับลูก", ctx.deps);
    expect(plain(cancelled)).toContain("ยกเลิก");
    const left = await ctx.repo.listReminders("U1");
    expect(left).toHaveLength(0);
  });

  it("claims each delivery key only once", async () => {
    const ctx = createTestDeps(NOW);
    expect(await ctx.repo.claimDelivery("rem@time", "rem")).toBe(true);
    expect(await ctx.repo.claimDelivery("rem@time", "rem")).toBe(false);
  });
});
