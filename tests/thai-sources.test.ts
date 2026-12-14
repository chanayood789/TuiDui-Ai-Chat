import { describe, expect, it, vi } from "vitest";
import { categoriesForQuery, matchThaiSource, THAI_SOURCES } from "@/src/ai/thai-sources";
import {
  SEARCH_REPLY_RULES,
  citationLabel,
  citationUrl,
  fetchLiveWebResults,
  formatLiveSearchContext,
  liveCitationSources,
  parseNewsRss,
  rankNewsItems,
  type NewsItem,
} from "@/src/ai/web-search";

const NOW = new Date("2026-12-12T12:00:00.000Z");
const SAME = "Sat, 12 Dec 2026 12:00:00 GMT";
const YESTERDAY = "Fri, 11 Dec 2026 12:00:00 GMT";
const STALE = "Fri, 12 Jun 2026 12:00:00 GMT";
const GOOGLE_ARTICLE = "https://news.google.com/rss/articles/CBMiSiamsport";

const REQUIRED_DOMAINS = [
  "thairath.co.th",
  "matichon.co.th",
  "khaosod.co.th",
  "dailynews.co.th",
  "sanook.com",
  "kapook.com",
  "thestandard.co",
  "pptvhd36.com",
  "thaipbs.or.th",
  "workpointtoday.com",
  "ch3plus.com",
  "amarintv.com",
  "mgronline.com",
  "tnnthailand.com",
  "komchadluek.net",
  "posttoday.com",
  "springnews.co.th",
  "thaipost.net",
  "bangkokbiznews.com",
  "prachachat.net",
  "thansettakij.com",
  "goldtraders.or.th",
  "longtunman.com",
  "kaohoon.com",
  "finnomena.com",
  "set.or.th",
  "siamsport.co.th",
  "sport.trueid.net",
  "trueid.net",
  "ballthai.com",
  "goal.com",
  "smmsport.com",
  "mainstand.co.th",
  "tmd.go.th",
  "prd.go.th",
  "blognone.com",
  "beartai.com",
  "droidsans.com",
  "pantip.com",
  "wongnai.com",
] as const;

function article(partial: Partial<NewsItem> & Pick<NewsItem, "title">): NewsItem {
  return {
    link: "",
    pubDate: SAME,
    source: "",
    sourceUrl: "",
    description: "",
    when: "",
    ...partial,
  };
}

function titles(items: readonly NewsItem[]): string[] {
  return items.map((item) => item.title);
}

describe("Thai source catalog", () => {
  it("includes every requested outlet and keeps ids unique", () => {
    expect(new Set(THAI_SOURCES.map((source) => source.id)).size).toBe(THAI_SOURCES.length);
    for (const source of THAI_SOURCES) {
      expect(source.name.length, source.id).toBeGreaterThan(0);
      expect(source.names.length, source.id).toBeGreaterThan(0);
      expect(source.domains.length, source.id).toBeGreaterThan(0);
    }
    const domains = new Set(THAI_SOURCES.flatMap((source) => source.domains));
    for (const domain of REQUIRED_DOMAINS) {
      expect(domains.has(domain), domain).toBe(true);
    }
    expect(THAI_SOURCES.filter((source) => source.category === "news")).toHaveLength(18);
    expect(THAI_SOURCES.filter((source) => source.category === "finance")).toHaveLength(8);
    expect(THAI_SOURCES.filter((source) => source.category === "sports")).toHaveLength(7);
    expect(THAI_SOURCES.filter((source) => source.category === "weather")).toHaveLength(2);
    expect(THAI_SOURCES.filter((source) => source.category === "tech")).toHaveLength(5);
  });

  it("matches domains, including www and subdomains, and rejects lookalikes", () => {
    expect(matchThaiSource({ link: "https://www.thairath.co.th/news/1" })?.id).toBe("thairath");
    expect(matchThaiSource({ link: "https://WWW.Thairath.co.th/news/1" })?.id).toBe("thairath");
    expect(matchThaiSource({ link: "https://news.thairath.co.th/a" })?.id).toBe("thairath");
    expect(matchThaiSource({ link: "https://sport.trueid.net/detail/1" })?.id).toBe("trueid-sport");
    expect(matchThaiSource({ link: "https://www.trueid.net/sport" })?.id).toBe("trueid-sport");
    expect(matchThaiSource({ link: "https://www.thestandard.co/story" })?.name).toBe("The Standard");
    expect(matchThaiSource({ link: "https://thairath.co.th.evil.com/a" })).toBeNull();
    expect(matchThaiSource({ link: "https://notthairath.co.th/a" })).toBeNull();
    expect(matchThaiSource({ link: "https://www.thairath.co.th.example/a" })).toBeNull();
    expect(matchThaiSource({ link: "https://fake-thairath.co.th/a" })).toBeNull();
    expect(matchThaiSource({ link: "https://news.google.com/rss/articles/x" })).toBeNull();
    expect(matchThaiSource({ link: "https://example.com/sport/1" })).toBeNull();
  });

  it("matches Thai and English publisher names, including mixed spacing", () => {
    expect(matchThaiSource({ source: "The Standard" })?.id).toBe("thestandard");
    expect(matchThaiSource({ source: "เดอะสแตนดาร์ด" })?.id).toBe("thestandard");
    expect(matchThaiSource({ source: "เดอะ สแตนดาร์ด" })?.id).toBe("thestandard");
    expect(matchThaiSource({ source: "Siamsport" })?.id).toBe("siamsport");
    expect(matchThaiSource({ source: "สยามสปอร์ต" })?.id).toBe("siamsport");
    expect(matchThaiSource({ source: "กรุงเทพธุรกิจ" })?.id).toBe("bangkokbiz");
    expect(matchThaiSource({ source: "SET" })?.id).toBe("set");
    expect(matchThaiSource({ source: "Goal" })?.id).toBe("goal");
    expect(matchThaiSource({ source: "Goal.com" })?.id).toBe("goal");
    expect(matchThaiSource({ source: "setter weekly" })).toBeNull();
    expect(matchThaiSource({ source: "Goalkeeper Weekly" })).toBeNull();
    expect(matchThaiSource({ source: "ไทยรัฐออนไลน์" })?.id).toBe("thairath");
    expect(matchThaiSource({ source: "ไทยรัฐสปอร์ต" })?.id).toBe("thairath-sport");
  });
});

describe("news ranking", () => {
  const blog = article({
    title: "บล็อกไม่ดัง",
    link: "https://unknown-blog.example/post",
    source: "unknown blog",
    sourceUrl: "https://unknown-blog.example",
  });
  const thairath = article({
    title: "ไทยรัฐ",
    link: GOOGLE_ARTICLE,
    source: "ไทยรัฐออนไลน์",
    sourceUrl: "https://www.thairath.co.th",
  });
  const siamsport = article({
    title: "Siamsport",
    link: "https://news.google.com/rss/articles/SIAM",
    source: "Siamsport",
    sourceUrl: "https://www.siamsport.co.th",
  });
  const standard = article({
    title: "The Standard",
    link: "https://news.google.com/rss/articles/STD",
    source: "The Standard",
    sourceUrl: "https://www.thestandard.co",
  });

  it("ranks popular outlets above an unknown blog of the same recency", () => {
    expect(titles(rankNewsItems([blog, thairath], "ข่าวการเมือง", NOW))).toEqual(["ไทยรัฐ", "บล็อกไม่ดัง"]);
    expect(titles(rankNewsItems([blog, siamsport], "", NOW))).toEqual(["Siamsport", "บล็อกไม่ดัง"]);
    expect(titles(rankNewsItems([blog, standard], "", NOW))).toEqual(["The Standard", "บล็อกไม่ดัง"]);
    const peers = rankNewsItems(
      [
        article({ title: "สนุก", link: "https://www.sanook.com/a", source: "Sanook" }),
        article({ title: "มติชน", link: "https://www.matichon.co.th/a", source: "มติชน" }),
      ],
      "ข่าวการเมือง",
      NOW,
    );
    expect(titles(peers)).toEqual(["สนุก", "มติชน"]);
  });

  it("lets today's news beat a months-old story from a popular outlet", () => {
    const ranked = rankNewsItems(
      [
        article({ ...thairath, title: "ไทยรัฐเก่า", pubDate: STALE }),
        article({ ...blog, title: "ข่าววันนี้", pubDate: SAME }),
      ],
      "ข่าววันนี้",
      NOW,
    );
    expect(titles(ranked)).toEqual(["ข่าววันนี้", "ไทยรัฐเก่า"]);
  });

  it("lets this hour's unknown report beat yesterday's popular outlet", () => {
    const ranked = rankNewsItems(
      [
        article({ ...thairath, title: "ไทยรัฐเมื่อวาน", pubDate: YESTERDAY }),
        article({ ...blog, title: "เมื่อกี้", pubDate: SAME }),
      ],
      "",
      NOW,
    );
    expect(titles(ranked)).toEqual(["เมื่อกี้", "ไทยรัฐเมื่อวาน"]);
  });

  it("matches Siamsport by source url when the link is a Google News redirect", () => {
    const xml = `<?xml version="1.0"?>
<rss><channel>
<item>
  <title>บล็อก</title>
  <link>https://unknown-blog.example/a</link>
  <pubDate>${SAME}</pubDate>
  <source url="https://unknown-blog.example">unknown blog</source>
</item>
<item>
  <title>สกอร์พรีเมียร์ลีก</title>
  <link>${GOOGLE_ARTICLE}</link>
  <pubDate>${SAME}</pubDate>
  <source url="https://www.siamsport.co.th">Siamsport</source>
</item>
</channel></rss>`;
    const parsed = parseNewsRss(xml);
    const sport = parsed.find((item) => item.title === "สกอร์พรีเมียร์ลีก");
    expect(sport?.link).toBe(GOOGLE_ARTICLE);
    expect(sport?.sourceUrl).toBe("https://www.siamsport.co.th");
    expect(matchThaiSource(sport ?? {})?.id).toBe("siamsport");
    expect(titles(rankNewsItems(parsed, "ผลบอลพรีเมียร์ลีก", NOW))[0]).toBe("สกอร์พรีเมียร์ลีก");
  });

  it("boosts the matching category without letting a stale specialist outrank today's news", () => {
    const gold = article({
      title: "สมาคมค้าทองคำ",
      link: "https://www.goldtraders.or.th/today",
      source: "สมาคมค้าทองคำ",
    });
    const bureau = article({
      title: "กรมอุตุ",
      link: "https://www.tmd.go.th/forecast",
      source: "กรมอุตุนิยมวิทยา",
    });
    const phone = article({
      title: "Blognone",
      link: "https://www.blognone.com/node/1",
      source: "Blognone",
    });
    const market = article({
      title: "ตลาดหลักทรัพย์",
      link: "https://www.set.or.th/th/market",
      source: "ตลาดหลักทรัพย์",
    });

    expect(titles(rankNewsItems([blog, thairath, gold, siamsport], "ผลบอลพรีเมียร์ลีก", NOW))).toEqual([
      "Siamsport",
      "ไทยรัฐ",
      "สมาคมค้าทองคำ",
      "บล็อกไม่ดัง",
    ]);
    expect(titles(rankNewsItems([siamsport, thairath, gold], "ราคาทองวันนี้", NOW))).toEqual([
      "สมาคมค้าทองคำ",
      "Siamsport",
      "ไทยรัฐ",
    ]);
    const sanook = article({ title: "สนุก", link: "https://www.sanook.com/a", source: "Sanook" });
    expect(titles(rankNewsItems([sanook, bureau], "พยากรณ์อากาศ", NOW))[0]).toBe("กรมอุตุ");
    expect(titles(rankNewsItems([thairath, phone], "มือถือรุ่นใหม่", NOW))).toEqual(["Blognone", "ไทยรัฐ"]);
    expect(titles(rankNewsItems([sanook, market], "หุ้นวันนี้", NOW))[0]).toBe("ตลาดหลักทรัพย์");

    const staleSport = rankNewsItems(
      [
        article({ ...siamsport, title: "สปอร์ตเก่า", pubDate: STALE }),
        article({ ...thairath, title: "ไทยรัฐวันนี้", pubDate: SAME }),
      ],
      "ผลบอล พรีเมียร์ ลีก",
      NOW,
    );
    expect(titles(staleSport)).toEqual(["ไทยรัฐวันนี้", "สปอร์ตเก่า"]);
  });

  it("detects category words and ignores nearby lookalikes", () => {
    expect(categoriesForQuery("ราคาทองวันนี้").has("finance")).toBe(true);
    expect(categoriesForQuery("ผลบอลพรีเมียร์ลีก").has("sports")).toBe(true);
    expect(categoriesForQuery("ลา ลีกา").has("sports")).toBe(true);
    expect(categoriesForQuery("ฝนตกหนัก").has("weather")).toBe(true);
    expect(categoriesForQuery("iOS 26").has("tech")).toBe(true);
    expect([...categoriesForQuery("ratios")]).toEqual([]);
    expect([...categoriesForQuery("บรรยากาศงาน")]).toEqual([]);
    expect([...categoriesForQuery("กินข้าวหรือยัง")]).toEqual([]);
    expect(categoriesForQuery("").size).toBe(0);
  });

  it("keeps Thairath Sport distinct from general Thairath", () => {
    expect(matchThaiSource({ link: "https://www.thairath.co.th/sport/football/1", source: "ไทยรัฐ" })?.id).toBe("thairath-sport");
    expect(matchThaiSource({ link: "https://www.thairath.co.th/news/politics/1", source: "ไทยรัฐออนไลน์" })?.id).toBe("thairath");
    expect(titles(rankNewsItems(
      [
        article({ title: "การเมือง", link: "https://www.thairath.co.th/news/politics/1", source: "ไทยรัฐ" }),
        article({ title: "บอลไทยรัฐ", link: "https://www.thairath.co.th/sport/football/1", source: "ไทยรัฐสปอร์ต" }),
      ],
      "ฟุตบอล",
      NOW,
    ))).toEqual(["บอลไทยรัฐ", "การเมือง"]);
  });

  it("handles missing sources, bad dates, malformed urls, and empty input", () => {
    const broken = article({ title: "พัง", link: "http://[", sourceUrl: "not a url", source: "%%%", pubDate: "not-a-date" });
    const dated = article({ title: "มีวัน", link: "https://blog.example/ok", source: "" });
    const undatedTrusted = article({
      title: "ไม่มีวัน",
      link: "https://www.thairath.co.th/x",
      source: "",
      pubDate: "",
    });
    const futureBlog = article({
      title: "อนาคต",
      link: "https://blog.example/future",
      source: "blog",
      pubDate: "Mon, 12 Dec 2027 12:00:00 GMT",
    });
    const input = [broken, undatedTrusted, futureBlog, dated];
    const ranked = rankNewsItems(input, "ราคาทอง", NOW);
    expect(titles(ranked)).toEqual(["มีวัน", "ไม่มีวัน", "พัง", "อนาคต"]);
    const skewed = new Date(NOW.getTime() + 30 * 60 * 1000).toUTCString();
    expect(titles(rankNewsItems(
      [futureBlog, article({ ...dated, title: "ไทยรัฐตอนนี้", link: "https://www.thairath.co.th/now", source: "ไทยรัฐ", pubDate: skewed })],
      "",
      NOW,
    ))).toEqual(["ไทยรัฐตอนนี้", "อนาคต"]);
    expect(input.map((item) => item.title)).toEqual(["พัง", "ไม่มีวัน", "อนาคต", "มีวัน"]);
    expect(ranked[0]).toBe(dated);
    expect(rankNewsItems([], "ราคาทอง", NOW)).toEqual([]);
    expect(matchThaiSource({})).toBeNull();
    expect(matchThaiSource({ link: "http://[", sourceUrl: "://nope", source: "   " })).toBeNull();
    expect(parseNewsRss("")).toEqual([]);
    expect(parseNewsRss("<rss><channel><item><title></title></item></channel></rss>")).toEqual([]);
    expect(parseNewsRss("<item><title>ค้าง")).toEqual([]);
  });
});

describe("reference formatting", () => {
  it("uses the publisher name with the article url, including Google News redirects", () => {
    const sport = article({
      title: "ลิเวอร์พูลชนะ",
      link: GOOGLE_ARTICLE,
      source: "Siamsport",
      sourceUrl: "https://www.siamsport.co.th",
    });
    const gold = article({
      title: "ทองคำวันนี้",
      link: "https://www.thairath.co.th/gold",
      source: "ไทยรัฐออนไลน์",
      sourceUrl: "https://www.thairath.co.th",
    });
    expect(citationLabel(sport)).toBe("Siamsport");
    expect(citationUrl(sport)).toBe(GOOGLE_ARTICLE);
    expect(citationLabel(gold)).toBe("ไทยรัฐออนไลน์");
    expect(citationUrl(gold)).toBe("https://www.thairath.co.th/gold");

    const text = formatLiveSearchContext([gold, sport], NOW);
    expect(text).toContain("[1] ทองคำวันนี้ — ไทยรัฐออนไลน์");
    expect(text).toContain("[2] ลิเวอร์พูลชนะ — Siamsport");
    expect(text).toContain(SEARCH_REPLY_RULES);
    expect(text).not.toContain("แหล่งอ้างอิง:");
    expect(text).not.toContain("ไม่เกิน 3");
    expect(text).not.toContain(GOOGLE_ARTICLE);
  });

  it("falls back to the canonical name and the source url when the feed is incomplete", () => {
    const homepageOnly = article({
      title: "สำนักไม่มีชื่อในฟีด",
      link: " ",
      source: "",
      sourceUrl: "https://www.sanook.com/news/1",
    });
    const noUrl = article({ title: "ไม่มีลิงก์", link: "", source: "The Standard", sourceUrl: "" });
    expect(citationLabel(homepageOnly)).toBe("Sanook");
    expect(citationUrl(homepageOnly)).toBe("https://www.sanook.com/news/1");
    expect(citationLabel(noUrl)).toBe("The Standard");
    expect(citationUrl(noUrl)).toBe("");
    expect(citationLabel(article({ title: "หัวข้อบล็อก", source: "", link: "https://blog.example/a" }))).toBe("หัวข้อบล็อก");
    expect(citationUrl(article({
      title: "ลิงก์พัง",
      link: "http://[",
      source: "Sanook",
      sourceUrl: "https://www.sanook.com/news/2",
    }))).toBe("https://www.sanook.com/news/2");

    const text = formatLiveSearchContext([homepageOnly, noUrl], NOW);
    expect(text).toContain("[1] สำนักไม่มีชื่อในฟีด — Sanook");
    expect(text).toContain("[2] ไม่มีลิงก์ — The Standard");
    expect(text).not.toContain("แหล่งอ้างอิง:");
    expect(text).not.toContain("https://www.sanook.com/news/1");
  });

  it("parses quoted, unquoted, and entity-encoded source urls", () => {
    const xml = `<rss><channel>
<item>
  <title>ตัดคำพูด</title>
  <link>https://news.google.com/rss/articles/Q</link>
  <source url='https://www.thestandard.co/a'>The Standard</source>
</item>
<item>
  <title>ไม่มีเครื่องหมาย</title>
  <link>https://news.google.com/rss/articles/U</link>
  <source url=https://www.thairath.co.th>ไทยรัฐ</source>
</item>
<item>
  <title>มีแอมป์</title>
  <link>https://news.google.com/rss/articles/A</link>
  <source url="https://www.siamsport.co.th/news?id=1&amp;ref=rss">Siamsport</source>
</item>
<item>
  <title>ลิงก์จริง</title>
  <link>https://www.blognone.com/node/9</link>
  <description>ไม่มีแท็กซอร์ส</description>
</item>
</channel></rss>`;
    const parsed = parseNewsRss(xml, 10);
    expect(parsed.map((item) => item.sourceUrl)).toEqual([
      "https://www.thestandard.co/a",
      "https://www.thairath.co.th",
      "https://www.siamsport.co.th/news?id=1&ref=rss",
      "",
    ]);
    expect(matchThaiSource(parsed[3] ?? {})?.id).toBe("blognone");
  });

  it("omits a copy-paste reference block when nothing was found", () => {
    const text = formatLiveSearchContext([], NOW);
    expect(text).toContain("ผลการค้นหา");
    expect(text).toContain("ห้ามเขียนรายการ URL หรือหัวข้อแหล่งอ้างอิงเอง");
    expect(text).toContain("ผลฟุตบอลต้องมีหลักฐานจากอย่างน้อย 2 เว็บไซต์อิสระ");
    expect(text).not.toContain("แหล่งอ้างอิง:");
    expect(text).not.toContain("ต่อท้ายคำตอบด้วยแหล่งอ้างอิง");
  });

  it("keeps at most two unique publishers even when many stories match", () => {
    const publishers = [
      ["ไทยรัฐ", "https://www.thairath.co.th/a", "https://www.thairath.co.th"],
      ["ไทยรัฐ", "https://news.thairath.co.th/b", "https://www.thairath.co.th"],
      ["Sanook", "https://www.sanook.com/news/1", "https://www.sanook.com"],
      ["Sanook", "https://www.sanook.com/news/1?utm_source=rss", "https://www.sanook.com"],
      ["The Standard", "https://thestandard.co/story", "https://thestandard.co"],
      ["มติชน", "https://www.matichon.co.th/news/1", "https://www.matichon.co.th"],
      ["ข่าวสด", "https://www.khaosod.co.th/news/1", "https://www.khaosod.co.th"],
      ["PPTV HD 36", "https://www.pptvhd36.com/news/1", "https://www.pptvhd36.com"],
      ["Thai PBS", "https://www.thaipbs.or.th/news/1", "https://www.thaipbs.or.th"],
      ["Workpoint Today", "https://workpointtoday.com/news/1", "https://workpointtoday.com"],
    ] as const;
    const items = publishers.map(([source, link, sourceUrl], index) =>
      article({ title: `ข่าว ${index} ${source}`, link, source, sourceUrl }),
    );
    const sources = liveCitationSources(items);
    expect(sources).toHaveLength(2);
    expect(sources.map((source) => source.title)).toEqual(["ไทยรัฐ", "Sanook"]);
    expect(sources.map((source) => source.url)).toEqual([
      "https://www.thairath.co.th/a",
      "https://www.sanook.com/news/1",
    ]);

    const google = [0, 1, 2, 3, 4].map((index) =>
      article({
        title: `กูเกิล ${index}`,
        link: `https://news.google.com/rss/articles/STORY${index}`,
        source: index % 2 === 0 ? "ไทยรัฐ" : "Sanook",
        sourceUrl: index % 2 === 0 ? "https://www.thairath.co.th" : "https://www.sanook.com",
      }),
    );
    expect(liveCitationSources(google).map((source) => source.title)).toEqual(["ไทยรัฐ", "Sanook"]);
    expect(liveCitationSources([])).toEqual([]);
  });
});

describe("live fetch ranking", () => {
  it("returns trusted outlets first and still prefers a fresh unknown story over a stale popular one", async () => {
    const now = new Date();
    const fresh = now.toUTCString();
    const stale = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000).toUTCString();
    const feed = (thairathDate: string) => `<rss><channel>
<item>
  <title>บล็อก</title>
  <link>https://unknown-blog.example/a</link>
  <pubDate>${fresh}</pubDate>
  <source url="https://unknown-blog.example">unknown blog</source>
</item>
<item>
  <title>ไทยรัฐ</title>
  <link>https://news.google.com/rss/articles/TH</link>
  <pubDate>${thairathDate}</pubDate>
  <source url="https://www.thairath.co.th">ไทยรัฐออนไลน์</source>
</item>
</channel></rss>`;
    const sameAge = vi.fn(async () => new Response(feed(fresh), { status: 200 }));
    const tied = await fetchLiveWebResults("ข่าววันนี้", sameAge as typeof fetch);
    expect(tied.source).toBe("gnews");
    expect(tied.items.map((item) => item.title)).toEqual(["ไทยรัฐ", "บล็อก"]);

    const staleFeed = vi.fn(async () => new Response(feed(stale), { status: 200 }));
    const aged = await fetchLiveWebResults("ข่าววันนี้", staleFeed as typeof fetch);
    expect(aged.items.map((item) => item.title)).toEqual(["บล็อก", "ไทยรัฐ"]);
  });

  it("does not call the network for a blank query", async () => {
    const fetchImpl = vi.fn();
    await expect(fetchLiveWebResults("   ", fetchImpl as typeof fetch)).resolves.toEqual({ source: "none", items: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
