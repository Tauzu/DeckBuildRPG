import { describe, expect, it } from "vitest";
import { shareResultText, shareUrl } from "../src/shareResult.js";

describe("結果の共有文", () => {
  it("勝利・危険度ありの文にステージ・評価・手番・リンクが入る", () => {
    const text = shareResultText(
      { win: true, stageName: "古い街道", danger: 2, rank: "S", turnsPerPlayer: 18, players: 2 },
      "https://example.com/game",
    );
    expect(text).toContain("古い街道");
    expect(text).toContain("S");
    expect(text).toContain("18");
    expect(text).toContain("https://example.com/game");
    expect(text.length).toBeLessThan(200);
  });

  it("言語でリンク先が変わる", () => {
    expect(shareUrl("ja")).toContain("plicy.net");
    expect(shareUrl("en")).toContain("itch.io");
  });
});
