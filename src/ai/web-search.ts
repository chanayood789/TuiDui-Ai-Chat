import { formatBkkFullThai } from "@/src/time/bangkok";

export type LiveSearchSource = "gnews" | "bingnews" | "none";

export interface NewsItem {
  title: string;
  link: string;
  pubDate: string;
  source: string;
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

/** Parse Google News or Bing News RSS `<item>` entries. Freshest items come first. */
export function parseNewsRss(xml: string): NewsItem[] {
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
      description: description === title ? "" : description,
      when: published ? formatBkkFullThai(published) : "",
      publishedAt: published?.getTime() ?? Number.NEGATIVE_INFINITY,
    });
  }
  items.sort((a, b) => b.publishedAt - a.publishedAt);
  return items.slice(0, MAX_ITEMS).map((item) => ({
    title: item.title,
    link: item.link,
    pubDate: item.pubDate,
    source: item.source,
    description: item.description,
    when: item.when,
  }));
}

export function formatLiveSearchContext(items: NewsItem[], now: Date): string {
  const lines = items.map((item, index) => {
    const source = item.source ? ` — ${item.source}` : "";
    const when = item.when ? ` (${item.when})` : "";
    const blurb = item.description ? `\n    ${item.description}` : "";
    return `[${index + 1}] ${item.title}${source}${when}${blurb}`;
  });
  const refs = items.filter((item) => item.link).slice(0, 3);
  return [
    `ผลการค้นหาข่าว/ข้อมูลล่าสุด ณ ${formatBkkFullThai(now)}:`,
    ...lines,
    "",
    "ตอบจากผลการค้นหาด้านบนนี้เท่านั้น ห้ามแต่งคะแนน ราคา วันที่ หรือข้อเท็จจริงที่ไม่มีในรายการ",
    "ถ้าผลค้นหาไม่พอ ให้บอกตรงๆ ว่ายังไม่พบข้อมูลสด",
    "ต่อท้ายคำตอบด้วยแหล่งอ้างอิงไม่เกิน 3 ลิงก์จากรายการนี้เท่านั้น",
    ...(refs.length
      ? ["แหล่งอ้างอิง:", ...refs.map((item, index) => `${index + 1}. ${item.title}\n${item.link}`)]
      : []),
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

/**
 * Live headlines with no API key: Google News RSS, then Bing News RSS.
 * Returns `none` when both feeds fail or contain no items.
 */
export async function fetchLiveWebResults(query: string, fetchImpl: typeof fetch = fetch): Promise<LiveWebResult> {
  const q = query.trim().slice(0, 180);
  if (!q) return { source: "none", items: [] };
  const googleXml = await fetchRss(searchUrl("gnews", q), fetchImpl);
  if (googleXml) {
    const items = parseNewsRss(googleXml);
    if (items.length > 0) return { source: "gnews", items };
  }
  const bingXml = await fetchRss(searchUrl("bingnews", q), fetchImpl);
  if (bingXml) {
    const items = parseNewsRss(bingXml);
    if (items.length > 0) return { source: "bingnews", items };
  }
  return { source: "none", items: [] };
}
