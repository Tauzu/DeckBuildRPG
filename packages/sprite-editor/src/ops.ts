// 絵を直す操作（画面に頼らない部分）。絵は16行×16文字の文字列の配列で、"." は透明
import { padToFull, SPRITE_SIZE, TRANSPARENT, type SpriteFile } from "../../client/src/art/spriteData.js";

export type Grid = string[];

export const N = SPRITE_SIZE;

/** 16行にそろえた写し */
export function toGrid(rows: readonly string[]): Grid {
  return padToFull(rows);
}

export function getPixel(g: Grid, x: number, y: number): string {
  return g[y]?.[x] ?? TRANSPARENT;
}

/** 1ドット塗る。変わらなければ同じ配列を返す */
export function setPixel(g: Grid, x: number, y: number, ch: string): Grid {
  if (x < 0 || y < 0 || x >= N || y >= N || getPixel(g, x, y) === ch) return g;
  const out = [...g];
  const row = out[y]!;
  out[y] = row.slice(0, x) + ch + row.slice(x + 1);
  return out;
}

/** 同じ色でつながった範囲（上下左右）を塗る */
export function floodFill(g: Grid, x: number, y: number, ch: string): Grid {
  const from = getPixel(g, x, y);
  if (from === ch) return g;
  const cells = g.map((r) => [...r]);
  const stack: [number, number][] = [[x, y]];
  while (stack.length > 0) {
    const [cx, cy] = stack.pop()!;
    if (cx < 0 || cy < 0 || cx >= N || cy >= N || cells[cy]![cx] !== from) continue;
    cells[cy]![cx] = ch;
    stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
  }
  return cells.map((r) => r.join(""));
}

/** 絵全体をずらす（はみ出した分は消え、空いた分は透明） */
export function shift(g: Grid, dx: number, dy: number): Grid {
  const blank = TRANSPARENT.repeat(N);
  return Array.from({ length: N }, (_, y) => {
    const src = g[y - dy];
    if (src === undefined) return blank;
    return Array.from({ length: N }, (_, x) => src[x - dx] ?? TRANSPARENT).join("");
  });
}

/** 左右反転 */
export function flipH(g: Grid): Grid {
  return g.map((r) => [...r].reverse().join(""));
}

/** パレットの文字ごとに、使っている絵の数 */
export function paletteUsage(file: SpriteFile): Record<string, number> {
  const count: Record<string, number> = {};
  for (const s of Object.values(file.sprites)) {
    const used = new Set(s.frames.flat().join(""));
    for (const ch of used) if (ch !== TRANSPARENT) count[ch] = (count[ch] ?? 0) + 1;
  }
  return count;
}

/** 新しい色に使える文字（まだパレットにない英数字） */
export function freePaletteChars(file: SpriteFile): string[] {
  const all = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  return [...all].filter((ch) => !(ch in file.palette));
}
