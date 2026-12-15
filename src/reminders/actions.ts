import type { ScheduledReminderAction } from "@/src/db/types";
import { LIVE_SEARCH_UNAVAILABLE, type AiClient } from "@/src/ai/client";

export function parseScheduledReminderAction(text: string): ScheduledReminderAction | null {
  if (/youtube|ยูทูบ/i.test(text) && /ล่าสุด|ตอนล่าสุด/i.test(text) && /ส่งลิงก์|ส่ง link|ส่งคลิป/i.test(text)) {
    const match = /(?:youtube|ยูทูบ)\s*(?:รายการ)?\s+(.+?)\s*(?:ตอนล่าสุด|ล่าสุด)/i.exec(text);
    const query = match?.[1]?.replace(/^รายการ\s*/i, "").trim();
    if (query && query.length >= 3 && query.length <= 100) return { type: "youtube_latest", query };
  }

  const namedTeam = /(แมนซิตี้|แมนเชสเตอร์ ซิตี้|manchester city|man city|แมนยู|แมนเชสเตอร์ ยูไนเต็ด|manchester united|man united|ลิเวอร์พูล|liverpool|อาร์เซนอล|arsenal|เชลซี|chelsea|ลีดส์|leeds|สเปอร์ส|ท็อตแนม|tottenham|spurs|นิวคาสเซิล|newcastle|ไบรท์ตัน|brighton|แอสตัน วิลล่า|aston villa|เวสต์แฮม|west ham|เอฟเวอร์ตัน|everton|ฟูแล่ม|fulham|เบรนท์ฟอร์ด|brentford)/i.test(text);
  const resultIntent = /(ผลการแข่งขัน|ผลแข่ง|ผลบอล|สกอร์|ล่าสุด|นัดล่าสุด|ผล)/i.test(text);
  if (namedTeam && resultIntent && /ส่ง|บอก|รายงาน|แจ้ง/i.test(text)) {
    const query = text.replace(/^(?:ช่วย)?\s*(?:ส่ง|บอก|รายงาน|แจ้ง)\s*/i, "").replace(/\s*(?:มาให้หน่อย|มาให้|ให้หน่อย|หน่อย|มา|ด้วยนะครับ|ด้วยครับ|ด้วย)$/i, "").trim();
    if (query.length >= 4 && query.length <= 240) return { type: "sports_latest_result", query };
  }
  // General executable tasks: keep ordinary personal reminders (call, buy, pay, eat, etc.) as reminders.
  // Require a concrete information/delivery verb so a broad phrase is not silently executed.
  const executableIntent = /(?:ให้\\s*)?(?:ส่ง\\s*(?:ลิงก์|link|ข้อมูล|รายงาน|สรุป|ผล|ข่าว|ไฟล์)|ค้นหา|หาข้อมูล|สรุป(?:ข่าว|ข้อมูล|เรื่อง)|รายงาน(?:ข่าว|ผล|ข้อมูล)|ตรวจสอบข้อมูล|เช็กข้อมูล|เปรียบเทียบ)/i;
  if (executableIntent.test(text) && text.trim().length >= 5 && text.trim().length <= 500) {
    return { type: "assistant_task", instruction: text.trim().replace(/^ให้\\s*/i, "") };
  }
  return null;
}

function youtubeVideoIds(answer: string): string[] {
  const ids = new Set<string>();
  const pattern = /https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?[^\s<>]*?v=|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/gi;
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
  history: Array<{ role: "user" | "assistant"; content: string }> = [],
): Promise<string> {
  if (!ai.enabled) throw new Error("AI search is unavailable");
  if (action.type === "assistant_task") {
    const answer = await ai.chat({
      system: "คุณคือผู้ช่วยที่ต้องทำคำสั่งตามเวลาที่ผู้ใช้ตั้งไว้ให้สำเร็จ ใช้ประวัติสนทนาที่ให้มาเพื่อค้นหาข้อมูลเดิม เช่น ลิงก์ประชุม ห้ามแต่ง URL ลิงก์ ตัวเลข หรือข้อเท็จจริงขึ้นเอง หากข้อมูลที่จำเป็นไม่มีในประวัติหรือค้นหายืนยันไม่ได้ ให้บอกตรงๆ ว่าขาดข้อมูลอะไรและขอให้ผู้ใช้ส่งข้อมูลนั้นอีกครั้ง อย่าตอบว่าทำการส่งไปยังบุคคลหรือระบบภายนอกแล้ว หากคุณทำได้เพียงส่งผลลัพธ์กลับใน LINE ให้ระบุผลลัพธ์นั้นอย่างชัดเจน สำหรับข้อมูลปัจจุบันให้ใช้ web search และแนบแหล่งอ้างอิงอย่างน้อย 2 แหล่งเมื่อทำได้",
      history: history.slice(-16),
      user: action.instruction,
      aiMode: "deep",
      webSearchEnabled: true,
    });
    if (answer.trim() === LIVE_SEARCH_UNAVAILABLE || answer.includes("ค้นหาข้อมูลสดจากเว็บไม่ได้")) {
      throw new Error("Live search is temporarily unavailable");
    }
    return answer;
  }
  if (action.type === "sports_latest_result") {
    const answer = await ai.chat({
      system: "คุณเป็นผู้ช่วยรายงานผลฟุตบอลจากข้อมูลสดเท่านั้น ต้องตรวจผลการแข่งขันของทีมที่ผู้ใช้ระบุจากแหล่งข้อมูลเว็บอย่างน้อย 2 แหล่งที่เป็นอิสระกัน ตรวจวันแข่งขันและเลือกเฉพาะนัดล่าสุดที่แข่งจบแล้ว ระบุคู่แข่ง สกอร์ รายการ และวันที่แข่ง พร้อมแหล่งอ้างอิง ห้ามเดาหรือใช้ข่าวเก่าแทนผลล่าสุด หากยืนยันไม่ได้ให้บอกตรงๆ",
      history: [],
      user: action.query,
      aiMode: "deep",
      webSearchEnabled: true,
    });
    if (answer.trim() === LIVE_SEARCH_UNAVAILABLE || answer.includes("ค้นหาข้อมูลสดจากเว็บไม่ได้")) {
      throw new Error("Live sports search is temporarily unavailable");
    }
    return answer;
  }
  if (action.type !== "youtube_latest") throw new Error("Unsupported scheduled action");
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
