import { MAX_VISIBLE_SOURCES, selectTopSources, type WebSource } from "@/src/ai/routing";
import { formatBkkFullThai } from "@/src/time/bangkok";
import {
  categoriesForQuery,
  matchThaiSource,
  publisherNameMatches,
  type ThaiSourceCategory,
} from "@/src/ai/thai-sources";

export type LiveSearchSource = "gnews" | "bingnews" | "none";

export interface NewsItem {
  title: string;
  link: string;
  pubDate: string;
  source: string;
  /** Homepage or article URL from `<source url="...">`, when the feed provides one. */
  sourceUrl: string;
  description: string;
  when: string;
}

export interface LiveWebResult {
  source: LiveSearchSource;
  items: NewsItem[];
}

const RSS_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const RSS_TIMEOUT_MS = 4500;
const MAX_ITEMS = 8;
/** Parse a wider pool, then keep the best 8 after source ranking. */
const RANK_POOL = 40;
const HOUR_MS = 3_600_000;
/**
 * Recency is priced in hours so a popular site cannot bury today's news.
 * A trusted outlet is worth 4 hours. An on-topic category match is worth 6 more.
 * Stories older than 60 days share a recency floor of zero.
 */
const POINT_PER_HOUR = 10;
const MAX_RECENCY_HOURS = 24 * 60;
const MAX_FUTURE_HOURS = 3;
const TRUSTED_POINTS = 4 * POINT_PER_HOUR;
const CATEGORY_POINTS = 6 * POINT_PER_HOUR;

function queryEvidenceMatch(query: string, evidence: string): boolean {
  const normalize = (value: string) => value.toLocaleLowerCase("th").replace(/[^\\p{L}\\p{N}]+/gu, "");
  const q = normalize(query);
  const e = normalize(evidence);
  if (!q || !e) return false;
  if (q.length <= 4) return e.includes(q);
  const grams = (value: string) => {
    const result = new Set<string>();
    for (let i = 0; i < value.length - 1; i += 1) result.add(value.slice(i, i + 2));
    return result;
  };
  const wanted = grams(q);
  const available = grams(e);
  let overlap = 0;
  for (const gram of wanted) if (available.has(gram)) overlap += 1;
  return overlap >= 2 && overlap / wanted.size >= 0.12;
}

function fromCode(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => fromCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => fromCode(Number(dec)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

export function cleanXmlText(value: string): string {
  let text = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  text = decodeEntities(text);
  if (/&(?:#|lt|gt|quot|apos|amp|nbsp)/i.test(text)) text = decodeEntities(text);
  return text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function tagText(block: string, tag: string): string {
  const match = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${tag}>`, "i").exec(block);
  if (!match?.[1]) return "";
  return cleanXmlText(match[1]);
}

function linkOf(block: string): string {
  const text = tagText(block, "link");
  if (/^https?:\/\//i.test(text)) return text;
  const href = /<(?:[\w.-]+:)?link\b[^>]*\bhref=(["'])(https?:\/\/[^"']+)\1/i.exec(block);
  if (href?.[2]) return cleanXmlText(href[2]);
  const guid = tagText(block, "guid");
  return /^https?:\/\//i.test(guid) ? guid : text;
}

function parsePubDate(value: string): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function sourceUrlOf(block: string): string {
  const tag = /<(?:[\w.-]+:)?source\b([^>]*)>/i.exec(block);
  if (!tag?.[1]) return "";
  const attr = /\burl\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(tag[1]);
  const raw = cleanXmlText(attr?.[1] ?? attr?.[2] ?? attr?.[3] ?? "");
  return /^https?:\/\//i.test(raw) ? raw : "";
}

/** Parse Google News or Bing News RSS `<item>` entries. Freshest items come first. */
export function parseNewsRss(xml: string, limit = MAX_ITEMS): NewsItem[] {
  if (!xml) return [];
  const items: Array<NewsItem & { publishedAt: number }> = [];
  const pattern = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) {
    const block = match[1] ?? "";
    const title = tagText(block, "title");
    if (!title) continue;
    const pubDate = tagText(block, "pubDate");
    const published = parsePubDate(pubDate);
    const description = tagText(block, "description").slice(0, 240);
    items.push({
      title,
      link: linkOf(block),
      pubDate,
      source: tagText(block, "source"),
      sourceUrl: sourceUrlOf(block),
      description: description === title ? "" : description,
      when: published ? formatBkkFullThai(published) : "",
      publishedAt: published?.getTime() ?? Number.NEGATIVE_INFINITY,
    });
  }
  items.sort((a, b) => b.publishedAt - a.publishedAt);
  return items.slice(0, limit).map((item) => ({
    title: item.title,
    link: item.link,
    pubDate: item.pubDate,
    source: item.source,
    sourceUrl: item.sourceUrl,
    description: item.description,
    when: item.when,
  }));
}

function ageHours(publishedAt: number, nowMs: number): number {
  return Math.max(0, (nowMs - publishedAt) / HOUR_MS);
}

/** A usable timestamp, or null when it is missing or more than a few hours ahead. */
function publishedMillis(pubDate: string, nowMs: number): number | null {
  const published = parsePubDate(pubDate);
  if (!published) return null;
  if (published.getTime() - nowMs > MAX_FUTURE_HOURS * HOUR_MS) return null;
  return Math.min(published.getTime(), nowMs);
}

function recencyPoints(pubDate: string, nowMs: number): number {
  const publishedAt = publishedMillis(pubDate, nowMs);
  if (publishedAt === null) return 0;
  const age = Math.min(ageHours(publishedAt, nowMs), MAX_RECENCY_HOURS);
  return Math.round((MAX_RECENCY_HOURS - age) * POINT_PER_HOUR);
}

function scoreNewsItem(item: NewsItem, categories: ReadonlySet<ThaiSourceCategory>, nowMs: number): number {
  const recency = recencyPoints(item.pubDate, nowMs);
  const match = matchThaiSource(item);
  if (!match) return recency;
  const category = categories.has(match.category) ? CATEGORY_POINTS : 0;
  return recency + TRUSTED_POINTS + category;
}

/**
 * Order items by freshness, with a small boost for trusted Thai outlets.
 * An on-topic category match (gold, sports, weather, tech, finance) adds six further hours.
 * Equal scores keep the newer item, then the original order.
 */
export function rankNewsItems(items: readonly NewsItem[], query: string, now: Date = new Date()): NewsItem[] {
  const categories = categoriesForQuery(query);
  const nowMs = now.getTime();
  return items
    .map((item, index) => ({
      item,
      index,
      score: scoreNewsItem(item, categories, nowMs),
      publishedAt: publishedMillis(item.pubDate, nowMs) ?? Number.NEGATIVE_INFINITY,
    }))
    .sort((a, b) => b.score - a.score || b.publishedAt - a.publishedAt || a.index - b.index)
    .map((row) => row.item);
}

/** Publisher name for `แหล่งอ้างอิง`. Keeps the feed's own wording when it matches. */
export function citationLabel(item: NewsItem): string {
  const raw = item.source.trim();
  const match = matchThaiSource(item);
  if (match) {
    if (raw && publisherNameMatches(match, raw)) return raw;
    return match.name;
  }
  return raw || item.title;
}

function isUsableHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed) || /\s/.test(trimmed)) return false;
  try {
    return new URL(trimmed).hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * Article URL, or the `<source url>` when the article link is missing or malformed.
 * Google News article redirects stay as the article URL.
 */
export function citationUrl(item: Pick<NewsItem, "link" | "sourceUrl">): string {
  const link = item.link.trim();
  if (isUsableHttpUrl(link)) return link;
  const sourceUrl = item.sourceUrl.trim();
  if (isUsableHttpUrl(sourceUrl)) return sourceUrl;
  return "";
}

function shownSource(item: NewsItem): string {
  const label = citationLabel(item);
  if (!label || label === item.title.trim()) return "";
  return label;
}

/**
 * Shared by grounded search and the RSS fallback. The app appends the sources,
 * so the model must not paste its own link list under the answer.
 */
export const SEARCH_REPLY_RULES = `กติกาการตอบคำถามที่ค้นข้อมูลจากอินเทอร์เน็ต (ใช้กับทุกหัวข้อ):
- ให้ค้นข้อมูลจากเว็บก่อนเขียนคำตอบเสมอ และใช้เนื้อหาที่เครื่องมือค้นพบในรอบนี้เป็นฐานของข้อเท็จจริง ห้ามตอบจากความจำแล้วค่อยแนบลิงก์ประกอบ
- อ่านรายละเอียด/ข้อความสรุปของแหล่งค้นหา ไม่ใช่ดูเพียงชื่อเว็บหรือ URL แหล่งอ้างอิงต้องสนับสนุนข้อเท็จจริงที่กล่าวจริง และควรเป็นหน้าบทความ/หน้าข้อมูลเฉพาะที่เกี่ยวข้อง ไม่ใช่หน้าแรกหรือหน้ารวมทั่วไป หากมีข้อมูลต้นทางหรือแหล่งทางการให้เลือกใช้ก่อน
- ทุกข้อเท็จจริงที่ตรวจสอบได้ เช่น ชื่อบุคคล องค์กร สถานที่ ตัวเลข ราคา วันที่ เวลา สถานะ กฎเกณฑ์ และเหตุการณ์ ต้องตรงกับหลักฐานจากผลค้นหา ห้ามแต่งรายละเอียด เติมตัวเลข หรืออนุมานเกินกว่าที่แหล่งข้อมูลรองรับ\n- ก่อนแนบแหล่งอ้างอิง ให้ตรวจทีละแหล่งว่าชื่อเรื่องและเนื้อหาที่ดึงมาเกี่ยวข้องกับคำถาม และสนับสนุนข้อเท็จจริงที่กล่าวจริง ห้ามแนบลิงก์เพียงเพราะเป็นสำนักข่าวเดียวกันหรือมีคำค้นบางคำตรงกัน หากแหล่งใดไม่รองรับคำตอบ ให้ตัดแหล่งนั้นออก และห้ามใช้แหล่งที่ไม่เกี่ยวข้องมาสร้างความน่าเชื่อถือ\n- หากหลักฐานมีเพียงพาดหัวหรือข้อความสั้นที่ไม่ยืนยันรายละเอียดสำคัญ เช่น คะแนน ผู้ทำประตู ตัวเลข ราคา หรือวันที่ ห้ามเติมรายละเอียดเหล่านั้น ให้รายงานเฉพาะสิ่งที่ตรวจสอบได้หรือแจ้งว่ายังยืนยันไม่ได้
- ห้ามแต่งคะแนน ราคา วันที่ ตัวเลข หรือรายละเอียดที่ไม่มีหลักฐานจากผลค้นหา
- ตรวจวันที่และเวลาของข้อมูลให้เหมาะกับคำถาม แยกวันที่เผยแพร่ วันที่เกิดเหตุ และวันที่มีผลบังคับใช้ให้ชัดเจน ระบุเขตเวลาเมื่อมีผลต่อคำตอบ และอย่านำข้อมูลเก่ามาเสนอเป็นข้อมูลปัจจุบัน
- สำหรับคำถามผลฟุตบอล/ผลการแข่งขันล่าสุด ให้ใช้ทีมชายชุดใหญ่เป็นค่าเริ่มต้น เว้นแต่ผู้ใช้ระบุทีมหญิงหรือชุดเยาวชน ตรวจวันที่แข่งขันจริงและเลือกนัดที่แข่งจบล่าสุดตามเวลาปัจจุบัน ไม่ใช่เลือกข่าวที่เผยแพร่ใหม่ที่สุด
- ผลฟุตบอลต้องมีหลักฐานจากอย่างน้อย 2 เว็บไซต์อิสระที่ยืนยันคู่แข่ง สกอร์ และวันแข่งขันตรงกัน หรือมีรายงานผลอย่างเป็นทางการจากลีก/สโมสร หากไม่มีหลักฐานตามนี้ให้บอกว่ายังยืนยันไม่ได้ ห้ามคาดเดาหรือใช้ผลเก่าทดแทน
- เมื่อใช้หลายแหล่ง ให้ตรวจว่าข้อมูลสอดคล้องกัน หากขัดแย้งกันให้เปิดเผยความขัดแย้งและไม่เลือกตัวเลข/ข้อสรุปเองโดยไม่มีเหตุผล
- แยกให้ชัดระหว่างสิ่งที่แหล่งข้อมูลยืนยัน ความเห็น/การวิเคราะห์ และข้อจำกัดของข้อมูล อย่าเขียนการคาดการณ์หรือข้อสันนิษฐานให้ดูเหมือนข้อเท็จจริง
- หากผลค้นหาให้เพียงลิงก์โดยไม่มีเนื้อหาพอจะยืนยันคำตอบ หรือไม่มีแหล่งที่น่าเชื่อถือรองรับ ให้บอกตรงๆ ว่า "ยังยืนยันข้อมูลนี้จากแหล่งข้อมูลที่ค้นพบไม่ได้ครับ" และตอบเฉพาะส่วนที่ยืนยันได้ ห้ามเดาหรือสร้างคำตอบเพื่อให้ดูครบ
- ตอบตรงคำถามก่อน แล้วอธิบายด้วยรายละเอียดที่มีหลักฐานรองรับ ใช้ภาษาไทยเป็นธรรมชาติ กระชับ และให้บริบทที่จำเป็น
- ห้ามเขียนรายการ URL หรือหัวข้อแหล่งอ้างอิงเอง ระบบจะแนบแหล่งอ้างอิงจากผลค้นหาจริงให้เองไม่เกิน 2 แหล่ง`;

/** Publisher plus URL, highest-ranked first, capped and de-duplicated for the footer. */
export function liveCitationSources(items: readonly NewsItem[], limit = MAX_VISIBLE_SOURCES): WebSource[] {
  return selectTopSources(
    items.map((item) => ({ title: citationLabel(item), url: citationUrl(item) })),
    limit,
  );
}

export function formatLiveSearchContext(items: NewsItem[], now: Date): string {
  const lines = items.map((item, index) => {
    const source = shownSource(item);
    const sourceBit = source ? ` — ${source}` : "";
    const when = item.when ? ` (${item.when})` : "";
    const blurb = item.description ? `\n    ${item.description}` : "";
    return `[${index + 1}] ${item.title}${sourceBit}${when}${blurb}`;
  });
  return [
    `ผลการค้นหาข่าว/ข้อมูลล่าสุด ณ ${formatBkkFullThai(now)}:`,
    ...lines,
    "",
    SEARCH_REPLY_RULES,
  ].join("\n");
}

function searchUrl(kind: "gnews" | "bingnews", query: string): string {
  const q = encodeURIComponent(query);
  if (kind === "gnews") {
    return `https://news.google.com/rss/search?q=${q}&hl=th&gl=TH&ceid=TH:th`;
  }
  return `https://www.bing.com/news/search?q=${q}&format=rss&mkt=th-TH`;
}

async function fetchRss(url: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const response = await fetchImpl(url, {
      headers: {
        "User-Agent": RSS_USER_AGENT,
        Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      },
      signal: AbortSignal.timeout(RSS_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

function rankedItems(xml: string, query: string, now: Date): NewsItem[] {
  return rankNewsItems(parseNewsRss(xml, RANK_POOL).filter((item) => queryEvidenceMatch(query, `${item.title} ${item.description} ${item.source}`)), query, now).slice(0, MAX_ITEMS);
}

/**
 * Live headlines with no API key: Google News RSS, then Bing News RSS.
 * Returns `none` when both feeds fail or contain no items.
 * Trusted Thai outlets are ranked ahead of unknown sites of similar age.
 */
export async function fetchLiveWebResults(query: string, fetchImpl: typeof fetch = fetch): Promise<LiveWebResult> {
  const q = query.trim().slice(0, 180);
  if (!q) return { source: "none", items: [] };
  const now = new Date();
  const googleXml = await fetchRss(searchUrl("gnews", q), fetchImpl);
  if (googleXml) {
    const items = rankedItems(googleXml, q, now);
    if (items.length > 0) return { source: "gnews", items };
  }
  const bingXml = await fetchRss(searchUrl("bingnews", q), fetchImpl);
  if (bingXml) {
    const items = rankedItems(bingXml, q, now);
    if (items.length > 0) return { source: "bingnews", items };
  }
  return { source: "none", items: [] };
}
