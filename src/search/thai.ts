const STOP_PHRASES = [
  "จำได้หรือเปล่าว่า",
  "จำได้ไหมว่า",
  "จำได้มั้ยว่า",
  "ฉันเคยบอกไว้ว่า",
  "ฉันเคยบอกว่า",
  "ช่วยหา",
  "ช่วยค้น",
  "ค้นหา",
  "หาให้หน่อย",
  "หรือเปล่า",
  "ได้ไหม",
  "รูปภาพ",
  "ความจำ",
  "บันทึก",
  "ของฉัน",
  "โน้ต",
  "ไฟล์",
  "เรื่อง",
  "อะไร",
  "บ้าง",
  "หน่อย",
  "ไหม",
  "มั้ย",
  "ฉัน",
  "เรา",
  "ค่ะ",
  "คะ",
  "ครับ",
  "ค้น",
  "หา",
  "รูป",
  "นะ",
  "ว่า",
].sort((a, b) => b.length - a.length);

export function compact(value: string): string {
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\sๆฯ.,!?'"“”()[\]{}:：]/g, "");
}

export function searchScore(content: string, query: string): number {
  const hay = compact(content);
  const needle = compact(query);
  if (!hay || !needle) return 0;
  if (hay.includes(needle)) return 1000 + needle.length;

  let residual = ` ${query} `;
  for (const phrase of STOP_PHRASES) {
    residual = residual.split(phrase).join(" ");
  }
  const keys = new Set<string>();
  for (const part of residual.split(/\s+/)) {
    const token = compact(part);
    if (token.length >= 2) keys.add(token);
  }
  const whole = compact(residual);
  if (whole.length >= 2) keys.add(whole);

  let score = 0;
  for (const key of keys) {
    if (hay.includes(key)) score += 10 + key.length;
  }
  return score;
}

export function rankByQuery<T>(items: T[], query: string, textOf: (item: T) => string, limit = 5): Array<{ item: T; score: number }> {
  return items
    .map((item) => ({ item, score: searchScore(textOf(item), query) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function isAmbiguous(ranked: Array<{ score: number }>): boolean {
  if (ranked.length < 2) return false;
  const [first, second] = ranked;
  if (!first || !second) return false;
  return first.score < second.score * 1.25;
}
