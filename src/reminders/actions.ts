import type { ScheduledReminderAction } from "@/src/db/types";
import type { AiClient } from "@/src/ai/client";

export function parseScheduledReminderAction(text: string): ScheduledReminderAction | null {
  if (!/youtube|ยูทูบ/i.test(text) || !/ล่าสุด|ตอนล่าสุด/i.test(text) || !/ส่งลิงก์|ส่ง link|ส่งคลิป/i.test(text)) {
    return null;
  }
  const match = /(?:youtube|ยูทูบ)\\s*(?:รายการ)?\\s+(.+?)\\s*(?:ตอนล่าสุด|ล่าสุด)/i.exec(text);
  const query = match?.[1]?.replace(/^รายการ\\s*/i, "").trim();
  if (!query || query.length < 3 || query.length > 100) return null;
  return { type: "youtube_latest", query };
}

function youtubeVideoIds(answer: string): string[] {
  const ids = new Set<string>();
  const pattern = /https?:\\/\\/(?:www\\.)?(?:youtube\\.com\\/(?:watch\\?[^\\s<>]*?v=|shorts\\/)|youtu\\.be\\/)([A-Za-z0-9_-]{11})/gi;
  for (const match of answer.matchAll(pattern)) if (match[1]) ids.add(match[1]);
  return [...ids].slice(0, 5);
}

async function verifyVideo(id: string, query: string): Promise<{ title: string; author: string; url: string } | null> {
  const url = `https://www.youtube.com/watch?v=${id}`;
  const response = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`, {
    signal: AbortSignal.timeout(10_000),
    headers: { Accept: "application/json" },
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { title?: string; author_name?: string };
  const title = data.title?.trim() ?? "";
  const author = data.author_name?.trim() ?? "";
  if (!title.toLocaleLowerCase().includes(query.toLocaleLowerCase())) return null;
  if (!/thairath/i.test(author)) return null;
  return { title, author, url };
}

/** Searches only when the reminder becomes due, then verifies the actual YouTube video metadata. */
export async function executeScheduledReminderAction(
  action: ScheduledReminderAction,
  ai: AiClient,
): Promise<string> {
  if (action.type !== "youtube_latest") throw new Error("Unsupported scheduled action");
  if (!ai.enabled) throw new Error("AI search is unavailable");
  const answer = await ai.chat({
    system: "คุณเป็นผู้ช่วยค้นหาวิดีโอ YouTube เท่านั้น ต้องใช้การค้นหาเว็บจริง ห้ามเดาลิงก์หรือชื่อคลิป เลือกคลิปล่าสุดจากช่องทางการของ Thairath ที่ตรงกับรายการที่ผู้ใช้ระบุ ตอบชื่อคลิปและ URL YouTube ที่ค้นพบเท่านั้น หากไม่พบผลที่ยืนยันได้ให้บอกว่าไม่พบ",
    history: [],
    user: `ค้นหาวิดีโอ YouTube ตอนล่าสุดของรายการ "${action.query}" จากช่อง Thairath / Thairath Studio ใช้ผลการค้นหาเว็บล่าสุด และใส่ URL แบบ youtube.com/watch?v=VIDEO_ID ที่พบจริง`,
    aiMode: "deep",
    webSearchEnabled: true,
  });
  const ids = youtubeVideoIds(answer);
  for (const id of ids) {
    try {
      const verified = await verifyVideo(id, action.query);
      if (verified) return `เจอคลิปล่าสุดที่ค้นหาไว้แล้วครับ\n${verified.title}\nช่อง: ${verified.author}\n${verified.url}`;
    } catch {
      // Try another grounded YouTube result; never send an unverified URL.
    }
  }
  throw new Error("No verified official YouTube result was found");
}
