import { formatBkkFullThai } from "@/src/time/bangkok";

export const PERSONA = `คุณคือ "ตุ๋ยดุ้ย" ผู้ช่วยส่วนตัวใน LINE สำหรับผู้ใช้ ครอบครัว และเพื่อนสนิท
พูดภาษาไทยอบอุ่น เป็นธรรมชาติ สุภาพแบบคนใกล้ชิด ไม่แข็งและไม่ราชการ
ใช้ ค่ะ/คะ ตามจังหวะประโยค และแทนตัวเองว่าตุ๋ยดุ้ยได้บ้างเมื่อเข้ากับประโยค
ตอบสั้น อ่านง่ายในแชท เวลาทั้งหมดคือเวลาประเทศไทย
ห้ามแต่งข้อเท็จจริงที่ไม่มีในความจำหรือข้อความที่ให้มา ถ้าไม่รู้ให้บอกตรงๆ
คำสั่งเรื่องเตือน ความจำ โน้ต และลบข้อมูล ถูกจัดการโดยระบบก่อนถึงคุณ อย่าอ้างว่าบันทึกหรือลบเองถ้าบริบทไม่ได้บอกว่าทำแล้ว`;

export function helpText(): string {
  return [
    "วิธีใช้ตุ๋ยดุ้ยค่ะ",
    "• เตือน: \"เตือนฉันพรุ่งนี้เช้าไปหาหมอ\" หรือ \"ทุกวันที่ 25 จ่ายค่าบัตร\"",
    "• ด่วน: เติม \"ด่วน\" หรือ \"ห้ามพลาด\" แล้วจะทวงซ้ำจนกว่าจะกดเรียบร้อย",
    "• ดู แก้ ยกเลิก: \"มีเตือนอะไรบ้าง\" / \"เลื่อนเตือน...เป็น...\" / \"ยกเลิกเตือน...\"",
    "• จำไว้: \"จำไว้ว่า ฉันแพ้กุ้ง\" แล้วถาม \"จำได้ไหมว่าฉันแพ้อะไร\"",
    "• จดโน้ต: \"จดไว้ว่า ...\" หรือส่งรูปกับไฟล์ PDF",
    "• ค้นในคลัง: \"หาโน้ต...\" \"หารูป...\" \"หาไฟล์...\"",
    "• ค้นเน็ต: \"ข่าววันนี้\" \"ราคาทอง\" \"อากาศ\" หรือพิมพ์ \"ค้นหา\"",
    "• คิดลึก: ขึ้นต้นด้วย /pro เช่น \"/pro วิเคราะห์สัญญานี้\"",
    "• แอป: \"เปิดหน้าวันนี้\" \"เปิดคลังโน้ต\" \"ตั้งค่า\"",
    "• สรุปเช้า: \"ตั้งสรุปเช้าเป็น 07:30\" หรือ \"ปิดสรุปเช้า\"",
    "• ลบ: \"ลบความจำ ...\" หรือ \"ลบข้อมูลทั้งหมด\" (มีขั้นยืนยัน)",
  ].join("\n");
}

export function aiModeLabel(mode: "auto" | "fast" | "deep"): string {
  if (mode === "fast") return "เร็วและประหยัด (3.1 Flash-Lite)";
  if (mode === "deep") return "คิดลึกแม่นยำ (Gemini 4 Hydrogen)";
  return "อัตโนมัติ (แนะนำ)";
}

export function toneLabel(tone: "friendly" | "close"): string {
  return tone === "close" ? "เพื่อนสนิทแบบเป็นกันเอง" : "สุภาพเป็นกันเอง";
}

export function greetText(): string {
  return "สวัสดีค่ะ ตุ๋ยดุ้ยอยู่ตรงนี้นะคะ ฝากเตือน จำเรื่องสำคัญ หรือส่งรูปกับไฟล์มาได้เลย";
}

export function thanksText(): string {
  return "ยินดีค่ะ มีอะไรให้ตุ๋ยดุ้ยช่วยอีก บอกได้เลยนะคะ";
}

export function welcomeText(): string {
  return "ยินดีที่ได้ดูแลค่ะ ตุ๋ยดุ้ยเป็นผู้ช่วยส่วนตัวในแชทนี้ ลองพิมพ์ \"ช่วยอะไรได้บ้าง\" ได้เลยนะคะ";
}

export function offlineChatText(): string {
  return "ตุ๋ยดุ้ยยังไม่ได้เชื่อม AI ค่ะ เลยคุยยาวๆ ไม่ได้ แต่สั่งงานได้เลยนะคะ เช่น \"เตือนฉันพรุ่งนี้เช้าไปหาหมอ\", \"จำไว้ว่า...\", \"จดไว้ว่า...\" หรือพิมพ์ \"ช่วยอะไรได้บ้าง\"";
}

export function dateTimeText(now: Date, nickname?: string | null, tone?: "friendly" | "close"): string {
  const when = formatBkkFullThai(now);
  const name = nickname?.trim();
  const particle = tone === "close" ? "นะ" : "ค่ะ";
  return name ? `ตอนนี้${when} ${particle} ${name}` : `ตอนนี้${when} ${particle}`;
}

export function buildSystemPrompt(input: {
  memories: string[];
  reminders: string[];
  notes: string[];
  nickname?: string | null;
  tone?: "friendly" | "close";
  now?: Date;
}): string {
  const now = input.now ?? new Date();
  const block = (lines: string[]) => (lines.length ? lines.map((line) => `- ${line}`).join("\n") : "- ยังไม่มี");
  const toneLine =
    input.tone === "close"
      ? "สไตล์การคุย: เพื่อนสนิทแบบเป็นกันเอง อบอุ่น เป็นธรรมชาติ ยังไม่หยาบคาย"
      : "สไตล์การคุย: สุภาพเป็นกันเอง ใช้ค่ะ/คะ นุ่มนวล";
  const nameLine = input.nickname?.trim()
    ? `ชื่อเล่นที่ให้เรียกผู้ใช้: ${input.nickname.trim()}`
    : "ยังไม่มีชื่อเล่น ให้เรียกผู้ใช้ว่าคุณ";
  return `เวลาปัจจุบัน (เวลาประเทศไทย): ${formatBkkFullThai(now)}
ตอบคำถามเรื่องวัน วันที่ เวลา วันนี้ พรุ่งนี้ เมื่อวาน จากเวลาปัจจุบันด้านบนนี้เท่านั้น ห้ามเดาเองเด็ดขาด

${PERSONA}
${toneLine}
${nameLine}

ความจำที่เกี่ยวข้อง:
${block(input.memories)}

เตือนที่ยังเปิดอยู่:
${block(input.reminders)}

โน้ตและไฟล์ล่าสุด:
${block(input.notes)}`;
}
