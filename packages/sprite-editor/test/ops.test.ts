// ドット絵エディタの操作
import { describe, expect, it } from "vitest";
import { flipH, floodFill, freePaletteChars, paletteUsage, setPixel, shift, toGrid } from "../src/ops.js";

const blank = toGrid([]);

describe("操作", () => {
  it("16行にそろえる（足りない行は上に足す）", () => {
    const g = toGrid(["k..............."]);
    expect(g).toHaveLength(16);
    expect(g[15]).toBe("k...............");
  });

  it("1ドット塗る。同じ色なら同じ配列を返す", () => {
    const g = setPixel(blank, 2, 3, "k");
    expect(g[3]).toBe("..k.............");
    expect(setPixel(g, 2, 3, "k")).toBe(g);
    expect(setPixel(g, 16, 0, "k")).toBe(g);
  });

  it("塗りつぶしは、つながった同じ色だけを塗る", () => {
    let g = blank;
    for (let y = 0; y < 16; y++) g = setPixel(g, 8, y, "k"); // 縦の線で左右に分ける
    const f = floodFill(g, 0, 0, "r");
    expect(f[5]!.slice(0, 8)).toBe("rrrrrrrr");
    expect(f[5]!.slice(8)).toBe("k.......");
  });

  it("ずらす・左右反転", () => {
    const g = setPixel(blank, 0, 0, "k");
    expect(shift(g, 1, 1)[1]).toBe(".k..............");
    expect(shift(g, -1, 0)[0]).toBe("................");
    expect(flipH(g)[0]).toBe("...............k");
  });

  it("色ごとに使っている絵の数と、空いている文字", () => {
    const file = {
      palette: { k: { color: "#000000", name: "" }, r: { color: "#ff0000", name: "" } },
      sprites: { a: { frames: [["kk.............."]] }, b: { frames: [["k..............."], ["r..............."]] } },
    };
    expect(paletteUsage(file)).toEqual({ k: 2, r: 1 });
    expect(freePaletteChars(file)).not.toContain("k");
  });
});
