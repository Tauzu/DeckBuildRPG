// ドット絵のデータ（data/sprites.json）
import { defaultRegistry } from "@deckbuild/core";
import { describe, expect, it } from "vitest";
import raw from "../../../data/sprites.json";
import { makeSecondFrame, secondFrameOf, serializeSpriteFile, validateSpriteFile, type SpriteFile } from "../src/art/spriteData.js";
import { frame2For, spriteFor } from "../src/art/sprites.js";
import { STAMPS } from "../src/art/stamps.js";

const reg = defaultRegistry();
const file = raw as SpriteFile;

describe("data/sprites.json", () => {
  it("形が正しい", () => {
    expect(validateSpriteFile(raw)).toEqual([]);
  });

  it("すべてのカード・スタンプに絵がある", () => {
    for (const d of reg.all()) {
      expect(spriteFor(d.id, d.type === "hero" ? d.heroId : undefined), d.id).not.toBeNull();
    }
    for (const s of STAMPS) expect(s.sprite.length, s.id).toBeGreaterThan(0);
  });

  it("書き出して読み直すと同じになる（エディタが保存する形）", () => {
    expect(JSON.parse(serializeSpriteFile(file))).toEqual(file);
  });
});

describe("検証", () => {
  it("行の長さ、パレットにない文字、コマ数の誤りを見つける", () => {
    const bad: SpriteFile = {
      palette: { k: { color: "#000000", name: "" } },
      sprites: {
        a: { frames: [["k..............."]] },
        b: { frames: [["k.."]] },
        c: { frames: [["Z..............."]] },
        d: { frames: [] },
      },
    };
    const problems = validateSpriteFile(bad);
    expect(problems.some((p) => p.startsWith("b "))).toBe(true);
    expect(problems.some((p) => p.startsWith("c ") && p.includes('"Z"'))).toBe(true);
    expect(problems.some((p) => p.startsWith("d:"))).toBe(true);
    expect(problems.some((p) => p.startsWith("a"))).toBe(false);
  });
});

describe("2コマ目", () => {
  it("自動で作る2コマ目は大きさが変わらず、足元はそのまま", () => {
    for (const d of reg.all()) {
      const heroId = d.type === "hero" ? d.heroId : undefined;
      const a = spriteFor(d.id, heroId)!;
      const b = frame2For(d.id, heroId)!;
      expect(b.length).toBe(a.length);
      expect(b.every((r) => r.length === 16)).toBe(true);
      if (file.sprites[heroId ?? d.id]?.anim === undefined) expect(b.at(-1)).toBe(a.at(-1));
    }
  });

  it("描いた2コマ目があればそれを使う。none は動かさない", () => {
    const one = ["k...............", "................"];
    expect(makeSecondFrame(one, "none")).toBe(one);
    expect(makeSecondFrame(one, "float")).toEqual(["................", "k..............."]);
    const two = ["................", "................"];
    expect(secondFrameOf({ frames: [one, two] })).toBe(two);
  });
});
