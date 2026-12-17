import { enforceMaleVoice, buildSystemPrompt } from "@/src/bot/persona";
import type { BotDeps } from "@/src/bot/types";
import { textMessage } from "@/src/line/messages";
import type { LineMessage } from "@/src/line/types";

/** Handle a sticker as a conversational event, never as a web-search query. */
export async function handleIncomingSticker(
  userId: string,
  input: { keywords: string[]; text?: string },
  deps: BotDeps,
): Promise<LineMessage[]> {
  const user = await deps.repo.ensureUser(userId, { morningSummaryTime: deps.config.morningSummaryDefault });
  const meaning = [...input.keywords, ...(input.text?.trim() ? [input.text.trim()] : [])]
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(" / ");
  const userTurn = meaning
    ? `[ผู้ใช้ส่งสติกเกอร์ LINE มา คำอธิบายจาก LINE: ${meaning}] ตอบสนองตามความหมายและบทสนทนาก่อนหน้า`
    : "[ผู้ใช้ส่งสติกเกอร์ LINE มา แต่ LINE ไม่ได้ให้คำอธิบายความหมาย] ตอบรับอย่างเป็นธรรมชาติ อย่าเดาความหมายเฉพาะเจาะจง";
  let reply = enforceMaleVoice("ได้รับสติกเกอร์แล้วครับ 😊", user.tone, user.nickname);
  if (deps.ai.enabled) {
    try {
      const recent = await deps.repo.recentMessages(userId, 20);
      const history = recent.map((message) => ({ role: message.role, content: message.content }));
      const system = buildSystemPrompt({
        memories: [],
        reminders: [],
        notes: [],
        nickname: user.nickname,
        tone: user.tone,
        now: deps.now(),
      }) + `

กติกาเฉพาะเหตุการณ์สติกเกอร์ LINE:
- ข้อความล่าสุดเป็นสติกเกอร์ ไม่ใช่คำขอค้นคว้าหาข้อมูล
- ใช้เฉพาะคำอธิบายที่ LINE ให้มาและบริบทแชทก่อนหน้า
- ห้ามค้นเว็บ ห้ามสร้างหรือแนบหัวข้อแหล่งอ้างอิงหรือ URL
- ถ้าไม่มีคำอธิบายจาก LINE ห้ามเดาว่าสติกเกอร์เป็นภาพอะไรหรือสื่อความหมายอะไร ให้ตอบรับสั้นๆ อย่างเป็นธรรมชาติ
- ตอบเหมือนกำลังคุยกัน ไม่ต้องอธิบายข้อจำกัดทางเทคนิคหรือแสดงหมายเหตุภายในระบบ
- ตุ๋ยดุ้ยสามารถส่งสติกเกอร์ LINE จริงกลับได้ อย่าบอกว่าไม่สามารถส่งสติกเกอร์ได้`;
      const answer = await deps.ai.chat({
        system,
        history,
        user: userTurn,
        aiMode: user.aiMode,
        webSearchEnabled: false,
      });
      reply = enforceMaleVoice(answer, user.tone, user.nickname);
    } catch (error) {
      console.error("incoming sticker chat failed", error instanceof Error ? error.message : error);
      reply = enforceMaleVoice("ได้รับสติกเกอร์แล้วครับ 😊", user.tone, user.nickname);
    }
  }
  const messages = [textMessage(reply)];
  await deps.repo.addMessage(userId, "user", meaning ? `[สติกเกอร์ LINE: ${meaning}]` : "[สติกเกอร์ LINE]");
  await deps.repo.addMessage(userId, "assistant", reply.slice(0, 2000));
  return messages;
}
