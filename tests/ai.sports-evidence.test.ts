import { describe, expect, it } from "vitest";
import {
  buildExternalSearchQuery,
  independentSportsDomainCount,
  isNonMenSportsEvidence,
  scopeSportsEvidence,
  sourceDirectlySupportsSportsScore,
} from "@/src/ai/client";

describe("sports result evidence scope", () => {
  it("forces men's senior first-team scope for an unspecified club result query", () => {
    const query = buildExternalSearchQuery("ผลบอลแมนซิตี้ล่าสุด", "2026-12-17");
    expect(query).toContain("men's senior first team only");
    expect(query).toContain("exclude women's teams");
    expect(query).toContain("actual match date");
    expect(query).toContain("at least two independent domains");
    expect(query).toContain("latest sports news");
  });

  it("uses women's first-team scope only when the user explicitly asks for it", () => {
    const query = buildExternalSearchQuery("Man City Women latest result", "2026-12-17");
    expect(query).toContain("women's senior first team only");
    expect(query).not.toMatch(/(?:^| )men's senior first team only/);
  });

  it("recognizes women's and youth-team evidence as out of scope for default men's queries", () => {
    expect(isNonMenSportsEvidence("Manchester City Women beat Austria Wien")).toBe(true);
    expect(isNonMenSportsEvidence("Manchester City U21 match report")).toBe(true);
    expect(isNonMenSportsEvidence("Manchester City men's first team match report")).toBe(false);
  });

  it("removes women's-team source material before it reaches the answer model", () => {
    const result = scopeSportsEvidence({
      provider: "tavily+exa",
      sources: [
        { title: "Manchester City men beat Bradford", url: "https://www.mancity.com/news/mens-team/bradford" },
        { title: "Manchester City Women beat Austria Wien", url: "https://www.mancity.com/news/womens-team/austria" },
        { title: "Bradford 0-5 Man City: match report", url: "https://www.bbc.com/sport/football/example" },
      ],
      context: [
        "[1] Manchester City men beat Bradford\nURL: https://www.mancity.com/news/mens-team/bradford\nเนื้อหา: Men's first team match report.",
        "[2] Manchester City Women beat Austria Wien\nURL: https://www.mancity.com/news/womens-team/austria\nเนื้อหา: Women's Champions League match report.",
        "[3] Bradford 0-5 Man City: match report\nURL: https://www.bbc.com/sport/football/example\nเนื้อหา: Men's first team result.",
      ].join("\n\n"),
    }, "ผลบอลแมนซิตี้ล่าสุด");

    expect(result.sources.map((source) => source.url)).toEqual([
      "https://www.mancity.com/news/mens-team/bradford",
      "https://www.bbc.com/sport/football/example",
    ]);
    expect(result.context).not.toContain("Austria Wien");
    expect(result.context).toContain("Bradford");
  });

  it("counts independent registrable domains, not subdomains or a single official site", () => {
    expect(independentSportsDomainCount([
      { title: "A", url: "https://www.bbc.co.uk/sport/a" },
      { title: "B", url: "https://sport.bbc.co.uk/sport/b" },
      { title: "C", url: "https://mancity.com/news/c" },
    ])).toBe(2);
    expect(independentSportsDomainCount([
      { title: "A", url: "https://www.mancity.com/news/a" },
      { title: "B", url: "https://shop.mancity.com/news/b" },
    ])).toBe(1);
  });
  it("rejects citations that do not contain the exact score stated in the answer", () => {
    const query = "ผลบอลแมนซิตี้ล่าสุด";
    const answer = "แมนซิตี้ชนะเบรดฟอร์ด 5-0 เมื่อวันที่ 15 ธันวาคม";
    const context = [
      "[1] City fight back twice in six-goal thriller\\nURL: https://www.mancity.com/news/mens-team/chelsea\\nเนื้อหา: Manchester City drew 3-3 with Chelsea on 12 December.",
      "[2] Manchester City results\\nURL: https://www.premierleague.com/en/clubs/43/results/overview\\nเนื้อหา: Manchester City fixtures and results.",
      "[3] Manchester City beat Bradford City\\nURL: https://www.bbc.com/sport/football/bradford-city-man-city\\nเนื้อหา: Manchester City beat Bradford City 5-0 on 15 December.",
    ].join("\\n\\n");
    const sources = [
      { title: "City fight back twice", url: "https://www.mancity.com/news/mens-team/chelsea" },
      { title: "Manchester City results", url: "https://www.premierleague.com/en/clubs/43/results/overview" },
      { title: "Manchester City beat Bradford City", url: "https://www.bbc.com/sport/football/bradford-city-man-city" },
    ];

    expect(sourceDirectlySupportsSportsScore(sources[0]!, context, query, answer)).toBe(false);
    expect(sourceDirectlySupportsSportsScore(sources[1]!, context, query, answer)).toBe(false);
    expect(sourceDirectlySupportsSportsScore(sources[2]!, context, query, answer)).toBe(true);
  });

  it("accepts a score written from the opponent's home-team perspective", () => {
    const source = { title: "Bradford 0-5 Manchester City", url: "https://www.bbc.com/sport/football/bradford-city-man-city" };
    const context = "[1] Bradford 0-5 Manchester City\\nURL: https://www.bbc.com/sport/football/bradford-city-man-city\\nเนื้อหา: Bradford City 0-5 Manchester City.";
    expect(sourceDirectlySupportsSportsScore(source, context, "ผลบอลแมนซิตี้ล่าสุด", "แมนซิตี้ชนะ 5-0")).toBe(true);
  });

});
