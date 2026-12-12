/**
 * Popular Thai publishers used to rank live RSS results.
 * Match a feed by hostname (including `<source url>`) or by the publisher
 * name in `<source>`, in Thai or English.
 */

export type ThaiSourceCategory = "news" | "finance" | "sports" | "weather" | "tech";

export interface ThaiSource {
  id: string;
  category: ThaiSourceCategory;
  /** Name to show when the feed has no usable `<source>` text. */
  name: string;
  /** Publisher names as they appear in RSS. */
  names: readonly string[];
  /** Registrable domains. A subdomain such as `www.` still matches. */
  domains: readonly string[];
  /**
   * Path fragments for a section that shares another outlet's domain.
   * Domain alone does not match these entries.
   */
  pathHints?: readonly string[];
}

interface ThaiSourceInput {
  id: string;
  name: string;
  names: readonly string[];
  domains: readonly string[];
  pathHints?: readonly string[];
}

const THAI_LETTER = /[\u0E00-\u0E7F]/;

function catalog(category: ThaiSourceCategory, rows: readonly ThaiSourceInput[]): ThaiSource[] {
  return rows.map((row) => ({
    id: row.id,
    category,
    name: row.name,
    names: row.names,
    domains: row.domains,
    ...(row.pathHints ? { pathHints: row.pathHints } : {}),
  }));
}

export const THAI_SOURCES: readonly ThaiSource[] = [
  ...catalog("news", [
    { id: "thairath", name: "ไทยรัฐ", names: ["ไทยรัฐออนไลน์", "ไทยรัฐ", "thairath"], domains: ["thairath.co.th"] },
    { id: "matichon", name: "มติชน", names: ["มติชน", "matichon"], domains: ["matichon.co.th"] },
    { id: "khaosod", name: "ข่าวสด", names: ["ข่าวสด", "khaosod"], domains: ["khaosod.co.th"] },
    { id: "dailynews", name: "เดลินิวส์", names: ["เดลินิวส์", "dailynews", "daily news"], domains: ["dailynews.co.th"] },
    { id: "sanook", name: "Sanook", names: ["sanook", "สนุกดอทคอม"], domains: ["sanook.com"] },
    { id: "kapook", name: "Kapook", names: ["kapook", "กระปุกดอทคอม", "กระปุก"], domains: ["kapook.com"] },
    { id: "thestandard", name: "The Standard", names: ["the standard", "เดอะสแตนดาร์ด"], domains: ["thestandard.co"] },
    { id: "pptv", name: "PPTV HD 36", names: ["pptv hd 36", "pptvhd36", "pptv", "พีพีทีวี"], domains: ["pptvhd36.com"] },
    { id: "thaipbs", name: "Thai PBS", names: ["thai pbs", "thaipbs", "ไทยพีบีเอส"], domains: ["thaipbs.or.th"] },
    { id: "workpoint", name: "Workpoint Today", names: ["workpoint today", "workpoint", "เวิร์คพอยท์"], domains: ["workpointtoday.com"] },
    { id: "ch3plus", name: "CH3Plus", names: ["ch3plus", "ch3 plus", "ช่อง 3"], domains: ["ch3plus.com"] },
    { id: "amarin", name: "Amarin TV", names: ["amarin tv", "amarintv", "อมรินทร์ทีวี", "อมรินทร์"], domains: ["amarintv.com"] },
    { id: "mgr", name: "MGR Online", names: ["mgr online", "mgronline", "ผู้จัดการออนไลน์", "ผู้จัดการ"], domains: ["mgronline.com"] },
    { id: "tnn", name: "TNN Thailand", names: ["tnn thailand", "tnn", "ทีเอ็นเอ็น"], domains: ["tnnthailand.com"] },
    { id: "komchadluek", name: "คมชัดลึก", names: ["คมชัดลึก", "komchadluek"], domains: ["komchadluek.net"] },
    { id: "posttoday", name: "Post Today", names: ["post today", "โพสต์ทูเดย์"], domains: ["posttoday.com"] },
    { id: "spring", name: "Spring News", names: ["spring news", "สปริงนิวส์"], domains: ["springnews.co.th"] },
    { id: "thaipost", name: "ไทยโพสต์", names: ["ไทยโพสต์", "thaipost", "thai post"], domains: ["thaipost.net"] },
  ]),
  ...catalog("finance", [
    { id: "bangkokbiz", name: "กรุงเทพธุรกิจ", names: ["กรุงเทพธุรกิจ", "bangkok biz news"], domains: ["bangkokbiznews.com"] },
    { id: "prachachat", name: "ประชาชาติธุรกิจ", names: ["ประชาชาติธุรกิจ", "prachachat"], domains: ["prachachat.net"] },
    { id: "thansettakij", name: "ฐานเศรษฐกิจ", names: ["ฐานเศรษฐกิจ", "thansettakij"], domains: ["thansettakij.com"] },
    { id: "goldtraders", name: "สมาคมค้าทองคำ", names: ["สมาคมค้าทองคำ", "gold traders"], domains: ["goldtraders.or.th"] },
    { id: "longtunman", name: "ลงทุนแมน", names: ["ลงทุนแมน", "longtunman"], domains: ["longtunman.com"] },
    { id: "kaohoon", name: "ข่าวหุ้น", names: ["ข่าวหุ้น", "kaohoon"], domains: ["kaohoon.com"] },
    { id: "finnomena", name: "Finnomena", names: ["finnomena"], domains: ["finnomena.com"] },
    {
      id: "set",
      name: "ตลาดหลักทรัพย์",
      names: ["ตลาดหลักทรัพย์แห่งประเทศไทย", "ตลาดหลักทรัพย์", "set"],
      domains: ["set.or.th"],
    },
  ]),
  ...catalog("sports", [
    { id: "siamsport", name: "Siamsport", names: ["siamsport", "siam sport", "สยามสปอร์ต"], domains: ["siamsport.co.th"] },
    {
      id: "trueid-sport",
      name: "TrueID Sport",
      names: ["trueid sport", "trueid", "ทรูไอดี"],
      domains: ["sport.trueid.net", "trueid.net"],
    },
    { id: "ballthai", name: "Ballthai", names: ["ballthai", "บอลไทย"], domains: ["ballthai.com"] },
    { id: "goal", name: "Goal Thailand", names: ["goal thailand", "goal.com", "goal"], domains: ["goal.com"] },
    { id: "smmsport", name: "SMM Sport", names: ["smm sport", "smmsport"], domains: ["smmsport.com"] },
    { id: "mainstand", name: "Main Stand", names: ["main stand", "mainstand"], domains: ["mainstand.co.th"] },
    {
      id: "thairath-sport",
      name: "ไทยรัฐสปอร์ต",
      names: ["ไทยรัฐสปอร์ต", "thairath sport"],
      domains: ["thairath.co.th"],
      pathHints: ["/sport"],
    },
  ]),
  ...catalog("weather", [
    { id: "tmd", name: "กรมอุตุนิยมวิทยา", names: ["กรมอุตุนิยมวิทยา", "อุตุนิยมวิทยา"], domains: ["tmd.go.th"] },
    { id: "prd", name: "กรมประชาสัมพันธ์", names: ["กรมประชาสัมพันธ์", "prd"], domains: ["prd.go.th"] },
  ]),
  ...catalog("tech", [
    { id: "blognone", name: "Blognone", names: ["blognone", "บล็อกนัน"], domains: ["blognone.com"] },
    { id: "beartai", name: "Beartai", names: ["beartai", "แบไต๋"], domains: ["beartai.com"] },
    { id: "droidsans", name: "DroidSans", names: ["droidsans", "ดรอยด์แซนส์"], domains: ["droidsans.com"] },
    { id: "pantip", name: "Pantip", names: ["pantip", "พันทิป"], domains: ["pantip.com"] },
    { id: "wongnai", name: "Wongnai", names: ["wongnai", "วงใน"], domains: ["wongnai.com"] },
  ]),
];

const CATEGORY_PATTERNS: ReadonlyArray<{ category: Exclude<ThaiSourceCategory, "news">; pattern: RegExp }> = [
  { category: "finance", pattern: /ราคาทอง|ทองคำ|ทองรูปพรรณ|หุ้น|เศรษฐกิจ|การเงิน|ลงทุน|ตลาดหลักทรัพย์/ },
  { category: "sports", pattern: /ผลบอล|พรีเมียร์\s*ลีก|ลา\s*ลีกา|ฟุตบอล/ },
  { category: "weather", pattern: /พยากรณ์\s*อากาศ|ฝนตก|อากาศ/ },
  { category: "tech", pattern: /เทคโนโลยี|มือถือ|(?<![a-z0-9])(?:android|ios)(?![a-z0-9])/i },
];

export interface SourceRef {
  source?: string;
  sourceUrl?: string;
  link?: string;
}

export function categoriesForQuery(query: string): ReadonlySet<ThaiSourceCategory> {
  const text = query.normalize("NFC");
  const found = new Set<ThaiSourceCategory>();
  for (const rule of CATEGORY_PATTERNS) {
    if (rule.pattern.test(text)) found.add(rule.category);
  }
  return found;
}

export function matchThaiSource(ref: SourceRef): ThaiSource | null {
  const hosts = [hostnameFromUrl(ref.sourceUrl ?? ""), hostnameFromUrl(ref.link ?? "")].filter((host) => host.length > 0);
  const paths = [pathFromUrl(ref.sourceUrl ?? ""), pathFromUrl(ref.link ?? "")].filter((path) => path.length > 0);
  let best: { source: ThaiSource; score: number } | null = null;
  for (const candidate of THAI_SOURCES) {
    const score = scoreCandidate(candidate, ref.source ?? "", hosts, paths);
    if (score <= 0) continue;
    if (!best || score > best.score) best = { source: candidate, score };
  }
  return best?.source ?? null;
}

export function publisherNameMatches(source: ThaiSource, sourceText: string): boolean {
  return longestMatchingName(source.names, sourceText) > 0;
}

function hostnameFromUrl(value: string): string {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return "";
  try {
    return new URL(trimmed).hostname.replace(/\.$/, "").toLowerCase();
  } catch {
    return "";
  }
}

function pathFromUrl(value: string): string {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return "";
  try {
    return new URL(trimmed).pathname.toLowerCase();
  } catch {
    return "";
  }
}

function hostMatches(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const expected = domain.toLowerCase().replace(/\.$/, "");
  if (!host || !expected) return false;
  return host === expected || host.endsWith(`.${expected}`);
}

function scoreCandidate(entry: ThaiSource, sourceText: string, hosts: string[], paths: string[]): number {
  const domainScore = bestDomainScore(entry.domains, hosts);
  const nameScore = longestMatchingName(entry.names, sourceText) * 10;
  const pathScore = pathScoreOf(entry, paths, domainScore > 0);
  const section = (entry.pathHints?.length ?? 0) > 0;
  if (section && nameScore === 0 && pathScore === 0) return 0;
  if (!section && domainScore === 0 && nameScore === 0) return 0;
  return domainScore + nameScore + pathScore;
}

function bestDomainScore(domains: readonly string[], hosts: string[]): number {
  let best = 0;
  for (const host of hosts) {
    for (const domain of domains) {
      if (!hostMatches(host, domain)) continue;
      best = Math.max(best, 40 + domain.length);
    }
  }
  return best;
}

function pathScoreOf(entry: ThaiSource, paths: string[], domainMatched: boolean): number {
  if (!entry.pathHints?.length || !domainMatched) return 0;
  const hit = entry.pathHints.some((hint) => paths.some((path) => path.includes(hint)));
  return hit ? 80 : 0;
}

function longestMatchingName(names: readonly string[], sourceText: string): number {
  const text = normalizeName(sourceText);
  if (!text) return 0;
  let best = 0;
  for (const name of names) {
    const needle = normalizeName(name);
    if (needle.length < 3 || !aliasMatches(text, needle)) continue;
    best = Math.max(best, needle.length);
  }
  return best;
}

function aliasMatches(text: string, needle: string): boolean {
  return THAI_LETTER.test(needle) ? thaiAliasMatches(text, needle) : latinAliasMatches(text, needle);
}

function thaiAliasMatches(text: string, needle: string): boolean {
  const compactText = text.replace(/\s/g, "");
  const compactNeedle = needle.replace(/\s/g, "");
  if (compactNeedle.length < 3 || !compactText.includes(compactNeedle)) return false;
  if (compactNeedle.length >= 6) return true;
  return compactText.length <= compactNeedle.length + 8;
}

function latinAliasMatches(text: string, needle: string): boolean {
  const bounded = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(needle)}(?=$|[^a-z0-9])`, "i");
  if (bounded.test(text)) return true;
  const compactText = text.replace(/[^a-z0-9]/g, "");
  const compactNeedle = needle.replace(/[^a-z0-9]/g, "");
  if (compactNeedle.length < 6) return false;
  return compactText === compactNeedle || compactText.startsWith(compactNeedle);
}

function normalizeName(value: string): string {
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(/[._·•|/\\,+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
