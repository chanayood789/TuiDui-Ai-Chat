import { describe, expect, it } from "vitest";
import { handlePostback, handleText } from "@/src/bot/handle";
import { REMINDER_HONESTY_RULES } from "@/src/bot/persona";
import { runDueReminders } from "@/src/reminders/engine";
import { parseScheduledReminderAction } from "@/src/reminders/actions";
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
    expect(first).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(second).toEqual({ sent: 0, skipped: 0, failed: 0 });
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

  it("saves a typo reminder instead of letting general chat invent one", async () => {
    const now = bkkDateTime(2026, 4, 8, 2, 0);
    const ctx = createTestDeps(now);
    const chatUsers: string[] = [];
    ctx.deps.ai = {
      enabled: true,
      provider: "gemini",
      async chat(input) {
        chatUsers.push(input.user);
        return "แชททั่วไป";
      },
      async describeImage() {
        return "";
      },
      async summarizeDocument() {
        return "";
      },
    };

    const created = await handleText("U1", "เตือยอาบน้ำตอน 03.41", ctx.deps);
    expect(chatUsers).toEqual([]);
    expect(plain(created)).toContain("ตั้งเตือนให้แล้วครับ");
    expect(plain(created)).toContain("อาบน้ำ");
    expect(plain(created)).toContain("03:41");
    expect(plain(created)).not.toContain("จะให้เตือนเรื่อง");
    const saved = await ctx.repo.listReminders("U1");
    expect(saved).toHaveLength(1);
    expect(saved[0]?.text).toBe("อาบน้ำ");
    expect(saved[0]?.nextFireAt?.toISOString()).toBe(bkkDateTime(2026, 4, 8, 3, 41).toISOString());

    const missed = await handleText("U1", "ไม่เห็นเตือน", ctx.deps);
    expect(chatUsers).toEqual(["ไม่เห็นเตือน"]);
    expect(plain(missed)).toBe("แชททั่วไป");
    expect(plain(missed)).not.toContain("จะให้เตือนเรื่อง");
    expect(await ctx.repo.listReminders("U1")).toHaveLength(1);

    const edited = await handleText("U1", "เลื่อนเตือยอาบน้ำเป็น 4 โมงเย็น", ctx.deps);
    expect(plain(edited)).toContain("16:00");
    expect((await ctx.repo.listReminders("U1"))[0]?.text).toBe("อาบน้ำ");
  });

  it("schedules relative durations and does not store a complaint", async () => {
    const ctx = createTestDeps(NOW);
    let system = "";
    ctx.deps.ai = {
      enabled: true,
      provider: "gemini",
      async chat(input) {
        system = input.system;
        return "ยังไม่ได้บันทึกครับ ลองพิมพ์ เตือน <เรื่อง> <เวลา>";
      },
      async describeImage() {
        return "";
      },
      async summarizeDocument() {
        return "";
      },
    };

    const urgent = await handleText("U1", "เตือนด่วน อีก 2 นาที ทดสอบการ์ดใหม่", ctx.deps);
    expect(plain(urgent)).toContain("ทดสอบการ์ดใหม่");
    expect(plain(urgent)).toContain("โหมดด่วน");
    expect(plain(urgent)).toContain("10:02");

    const stove = await handleText("U1", "เตือนอีก 10 นาทีปิดเตา", ctx.deps);
    expect(plain(stove)).toContain("ปิดเตา");
    expect(plain(stove)).toContain("10:10");

    const saved = await ctx.repo.listReminders("U1");
    expect(saved.map((reminder) => reminder.text)).toEqual(["ทดสอบการ์ดใหม่", "ปิดเตา"]);
    expect(saved.find((reminder) => reminder.text === "ทดสอบการ์ดใหม่")?.urgent).toBe(true);
    expect(saved.find((reminder) => reminder.text === "ทดสอบการ์ดใหม่")?.nextFireAt?.toISOString()).toBe(
      new Date(NOW.getTime() + 2 * 60_000).toISOString(),
    );
    expect(saved.find((reminder) => reminder.text === "ปิดเตา")?.nextFireAt?.toISOString()).toBe(
      new Date(NOW.getTime() + 10 * 60_000).toISOString(),
    );

    const complaint = await handleText("U1", "ไม่เห็นเตือน", ctx.deps);
    expect(plain(complaint)).not.toContain("จะให้เตือนเรื่อง");
    expect(plain(complaint)).toContain("ยังไม่ได้บันทึก");
    expect(system).toContain(REMINDER_HONESTY_RULES);
    expect(system).toContain("ทดสอบการ์ดใหม่");
    expect(await ctx.repo.listReminders("U1")).toHaveLength(2);

    const listed = await handleText("U1", "มีเตือนอะไรบ้าง", ctx.deps);
    expect(plain(listed)).toContain("ปิดเตา");
    expect(plain(listed)).toContain("ทดสอบการ์ดใหม่");
  });

  it("stores and executes a delayed latest-YouTube action exactly once", async () => {
    const ctx = createTestDeps(NOW);
    const text = "อีก 10 นาทีส่งลิงก์ใน YouTube รายการ I Want to Believe ตอนล่าสุดมาให้";
    const created = await handleText("U1", text, ctx.deps);
    expect(plain(created)).toContain("ค้นหาคลิป YouTube ล่าสุด");
    const reminder = (await ctx.repo.listReminders("U1"))[0];
    expect(reminder?.action).toEqual({ type: "youtube_latest", query: "I Want to Believe" });
    expect(parseScheduledReminderAction("ส่งลิงก์ YouTube รายการ I Want to Believe ตอนล่าสุด")).toEqual({
      type: "youtube_latest",
      query: "I Want to Believe",
    });

    ctx.setNow(new Date(NOW.getTime() + 11 * 60_000));
    const executeAction = async () => "คลิปล่าสุดที่ตรวจสอบแล้ว\\nhttps://www.youtube.com/watch?v=abcdefghijk";
    const first = await runDueReminders({ repo: ctx.repo, line: ctx.line, now: ctx.deps.now(), executeAction });
    const second = await runDueReminders({ repo: ctx.repo, line: ctx.line, now: ctx.deps.now(), executeAction });
    expect(first).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(second).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect(ctx.line.pushed).toHaveLength(1);
    expect(plain(ctx.line.pushed[0]?.messages ?? [])).toContain("https://www.youtube.com/watch?v=abcdefghijk");
  });

  it("stores and executes a delayed latest football result action", async () => {
    const ctx = createTestDeps(NOW);
    const text = "อีก 1 นาที ส่งผลการแข่งขันของแมนยูล่าสุดมาให้หน่อย";
    const created = await handleText("U1", text, ctx.deps);
    expect(plain(created)).toContain("ค้นหาผลการแข่งขันล่าสุด");
    const reminder = (await ctx.repo.listReminders("U1"))[0];
    expect(reminder?.action).toEqual({
      type: "sports_latest_result",
      query: "ผลการแข่งขันของแมนยูล่าสุด",
    });
    expect(reminder?.nextFireAt?.getTime()).toBe(NOW.getTime() + 60_000);
    expect(parseScheduledReminderAction("ส่งผลการแข่งขันของแมนยูล่าสุดมาให้")).toEqual({
      type: "sports_latest_result",
      query: "ผลการแข่งขันของแมนยูล่าสุด",
    });

    ctx.setNow(new Date(NOW.getTime() + 60_000));
    const first = await runDueReminders({
      repo: ctx.repo,
      line: ctx.line,
      now: ctx.deps.now(),
      executeAction: async () => "ผลนัดล่าสุด: แมนเชสเตอร์ ยูไนเต็ด 2-1 คู่แข่ง\\nแหล่งอ้างอิง: https://example.com",
    });
    expect(first).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(plain(ctx.line.pushed[0]?.messages ?? [])).toContain("แมนเชสเตอร์ ยูไนเต็ด 2-1");
  });

  it("schedules general delayed tasks without the word เตือน and executes them with conversation context", async () => {
    const ctx = createTestDeps(NOW);
    await ctx.repo.addMessage("U1", "user", "ลิงก์ประชุมวันนี้ https://meet.google.com/abc-defg-hij");
    await ctx.repo.addMessage("U1", "assistant", "รับทราบครับ เก็บลิงก์ประชุมไว้แล้ว");
    const created = await handleText("U1", "อีก 5 นาทีให้ส่งลิงก์ประชุม", ctx.deps);
    expect(plain(created)).toContain("ลงมือทำตามคำสั่ง");
    const reminder = (await ctx.repo.listReminders("U1"))[0];
    expect(reminder?.action).toEqual({ type: "assistant_task", instruction: "ส่งลิงก์ประชุม" });
    expect(reminder?.nextFireAt?.getTime()).toBe(NOW.getTime() + 5 * 60_000);

    ctx.setNow(new Date(NOW.getTime() + 5 * 60_000));
    const result = await runDueReminders({
      repo: ctx.repo,
      line: ctx.line,
      now: ctx.deps.now(),
      executeAction: async (action, lineUserId) => {
        expect(action).toEqual({ type: "assistant_task", instruction: "ส่งลิงก์ประชุม" });
        expect(lineUserId).toBe("U1");
        const history = await ctx.repo.recentMessages(lineUserId, 16);
        expect(history.some((message) => message.content.includes("https://meet.google.com/abc-defg-hij"))).toBe(true);
        return "ลิงก์ประชุมที่บันทึกไว้: https://meet.google.com/abc-defg-hij";
      },
    });
    expect(result).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(plain(ctx.line.pushed[0]?.messages ?? [])).toContain("https://meet.google.com/abc-defg-hij");
  });

  it("keeps ordinary delayed personal reminders as reminders, not executable AI actions", async () => {
    const ctx = createTestDeps(NOW);
    await handleText("U1", "อีก 5 นาทีเตือนให้โทรหาแม่", ctx.deps);
    const reminder = (await ctx.repo.listReminders("U1"))[0];
    expect(reminder?.action ?? null).toBeNull();
    expect(reminder?.text).toContain("โทรหาแม่");
  });

  it("keeps a scheduled action pending when its search cannot be verified", async () => {
    const ctx = createTestDeps(NOW);
    await ctx.repo.addReminder({
      lineUserId: "U1",
      text: "ส่งลิงก์ YouTube รายการ I Want to Believe ตอนล่าสุด",
      action: { type: "youtube_latest", query: "I Want to Believe" },
      nextFireAt: new Date(NOW.getTime() - 1000),
      recurrence: null,
      hour: 9,
      minute: 0,
      weekday: null,
      dayOfMonth: null,
      urgent: false,
    });
    const result = await runDueReminders({
      repo: ctx.repo,
      line: ctx.line,
      now: NOW,
      executeAction: async () => { throw new Error("not verified"); },
    });
    expect(result).toEqual({ sent: 0, skipped: 0, failed: 1 });
    expect(ctx.line.pushed).toHaveLength(0);
    const saved = (await ctx.repo.listReminders("U1"))[0]!;
    expect(saved.nextFireAt?.getTime()).toBe(NOW.getTime() + 60_000);
    expect(saved.actionAttempts).toBe(1);
    expect(saved.actionLastError).toBe("not verified");
    ctx.setNow(new Date(NOW.getTime() + 60_000));
    await runDueReminders({
      repo: ctx.repo,
      line: ctx.line,
      now: ctx.deps.now(),
      executeAction: async () => { throw new Error("still unavailable"); },
    });
    const retried = await ctx.repo.getReminder(saved.id);
    expect(retried?.actionAttempts).toBe(2);
    expect(retried?.nextFireAt?.getTime()).toBe(NOW.getTime() + 60_000 + 5 * 60_000);
  });

  it("reuses a verified action result when LINE delivery fails", async () => {
    const ctx = createTestDeps(NOW);
    const reminder = await ctx.repo.addReminder({
      lineUserId: "U1",
      text: "ส่งลิงก์คลิป YouTube ล่าสุด",
      action: { type: "youtube_latest", query: "I Want to Believe" },
      nextFireAt: new Date(NOW.getTime() - 1000),
      recurrence: null,
      hour: 10,
      minute: 0,
      weekday: null,
      dayOfMonth: null,
      urgent: false,
    });
    let searches = 0;
    const push = ctx.line.pushWithRetryKey!.bind(ctx.line);
    ctx.line.pushWithRetryKey = async () => { throw new Error("LINE unavailable"); };
    await runDueReminders({
      repo: ctx.repo,
      line: ctx.line,
      now: NOW,
      executeAction: async () => { searches += 1; return "verified YouTube link"; },
    });
    const pending = await ctx.repo.getReminder(reminder.id);
    expect(pending?.actionResult).toBe("verified YouTube link");
    expect(pending?.nextFireAt?.getTime()).toBe(reminder.nextFireAt?.getTime());
    ctx.line.pushWithRetryKey = push;
    ctx.setNow(NOW);
    const retried = await runDueReminders({
      repo: ctx.repo,
      line: ctx.line,
      now: ctx.deps.now(),
      executeAction: async () => { searches += 1; return "unexpected second search"; },
    });
    expect(retried).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(searches).toBe(1);
    expect(ctx.line.pushed).toHaveLength(1);
    expect(plain(ctx.line.pushed[0]?.messages ?? [])).toContain("verified YouTube link");
  });
  it("retries an accepted push with the same LINE retry key if schedule update fails", async () => {
    const ctx = createTestDeps(NOW);
    const reminder = await ctx.repo.addReminder({
      lineUserId: "U1", text: "กินข้าว", nextFireAt: new Date(NOW.getTime() - 1000),
      recurrence: null, hour: 10, minute: 0, weekday: null, dayOfMonth: null, urgent: false,
    });
    const update = ctx.repo.updateReminder.bind(ctx.repo);
    let failOnce = true;
    ctx.repo.updateReminder = async (id, patch) => {
      if (failOnce && patch.lastFiredAt instanceof Date) {
        failOnce = false;
        throw new Error("database temporarily unavailable");
      }
      return update(id, patch);
    };
    const first = await runDueReminders({ repo: ctx.repo, line: ctx.line, now: NOW });
    expect(first.failed).toBe(1);
    expect(ctx.line.pushed).toHaveLength(1);

    const second = await runDueReminders({ repo: ctx.repo, line: ctx.line, now: NOW });
    expect(second.sent).toBe(1);
    expect(ctx.line.pushed).toHaveLength(1);
    expect(ctx.line.retryKeys).toHaveLength(2);
    expect(ctx.line.retryKeys[0]).toBe(ctx.line.retryKeys[1]);
    expect((await ctx.repo.getReminder(reminder.id))?.nextFireAt).toBeNull();
  });

  it("reclaims a reminder delivery claim after its worker lease expires", async () => {
    const ctx = createTestDeps(NOW);
    expect(await ctx.repo.claimDelivery("rem@time", "rem")).toBe(true);
    expect(await ctx.repo.claimDelivery("rem@time", "rem")).toBe(false);
    ctx.repo.deliveryClaims.set("rem@time", Date.now() - 11 * 60_000);
    expect(await ctx.repo.claimDelivery("rem@time", "rem")).toBe(true);
  });

  it("claims each delivery key only once", async () => {
    const ctx = createTestDeps(NOW);
    expect(await ctx.repo.claimDelivery("rem@time", "rem")).toBe(true);
    expect(await ctx.repo.claimDelivery("rem@time", "rem")).toBe(false);
  });
});
