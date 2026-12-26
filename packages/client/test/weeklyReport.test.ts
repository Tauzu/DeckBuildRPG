import { describe, expect, it } from "vitest";
// @ts-expect-error 型のない .mjs（GitHub Actions でそのまま動かすため）
import { summarize, toMarkdown } from "../../../scripts/stats-report.mjs";
// @ts-expect-error 同上
import { parseDays, sumWeek, weekMarkdown } from "../../../scripts/weekly-report.mjs";

const hit = (path: string, count: number, event = true) => ({ path, count, event });
const day = (date: string, start: number, win: number) =>
  toMarkdown(
    date,
    summarize([hit("/", start + 2, false), hit("start/solo/tutorial/d0/1p", start), hit("tutorial/turn/2", start - 1), hit("tutorial/turn/3", win), hit("finish/solo/tutorial/d0/win", win)]),
    [{ name: "", count: 3 }, { name: "plicy.net", count: 2 }],
  );

describe("週のまとめ", () => {
  it("毎日の数の書き方を、そのまま読み戻せる", () => {
    const days = parseDays([day("2026-12-24", 9, 2)]);
    expect(days.get("2026-12-24")).toMatchObject({
      open: 11, start: 9, solo: 9, finish: 2, win: 2,
      stages: { tutorial: { start: 9, win: 2, lose: 0 } }, turns: { 2: 8, 3: 2 }, refs: { "（直接）": 3, "plicy.net": 2 },
    });
  });
  it("7日分だけを足し、同じ日の書き直しは重ねない", () => {
    const days = parseDays([`${day("2026-12-17", 50, 50)}\n\n---\n\n${day("2026-12-18", 5, 1)}`, day("2026-12-24", 9, 9), day("2026-12-24", 9, 2)]);
    const week = sumWeek(days, "2026-12-24");
    expect(week).toMatchObject({ from: "2026-12-18", found: 2, start: 14, win: 3 });
    const md = weekMarkdown(week, sumWeek(days, "2026-12-17"));
    expect(md).toContain("| チュートリアルのクリア率 | 21%（3/14） | 100%（50/50） |");
    expect(md).toContain("2手番 12人、3手番 3人");
    expect(md).toContain("30 人より少ない");
  });
});
