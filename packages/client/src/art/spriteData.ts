// ドット絵のデータ（data/sprites.json）の形と、読み書き・検証・2コマ目の自動生成。
// ゲームとドット絵エディタ（packages/sprite-editor）の両方で使う。React などには頼らない

/** 1行16文字、1文字が1ドット。"." は透明、ほかはパレットの文字。16行より少なければ下にそろえる */
export type Sprite = readonly string[];

/** 2コマ目を自動で作るときのやり方。breathe：体を1ドット沈める（既定）、float：全体を上下、none：動かさない */
export type AnimKind = "breathe" | "float" | "none";

export interface PaletteEntry {
  color: string;
  name: string;
}

export interface SpriteEntry {
  /** 1コマ目は必ず。2コマ目はなくてもよい（なければ自動で作る） */
  frames: string[][];
  anim?: AnimKind;
}

export interface SpriteFile {
  palette: Record<string, PaletteEntry>;
  sprites: Record<string, SpriteEntry>;
}

export const SPRITE_SIZE = 16;
export const TRANSPARENT = ".";

/** 形の誤りを一覧にする（空なら正しい） */
export function validateSpriteFile(raw: unknown): string[] {
  const problems: string[] = [];
  if (typeof raw !== "object" || raw === null) return ["ファイルの形が違います"];
  const f = raw as Partial<SpriteFile>;
  if (typeof f.palette !== "object" || f.palette === null) problems.push("palette がありません");
  if (typeof f.sprites !== "object" || f.sprites === null) problems.push("sprites がありません");
  if (problems.length > 0) return problems;
  for (const [ch, p] of Object.entries(f.palette!)) {
    if (ch.length !== 1 || ch === TRANSPARENT) problems.push(`パレットの文字は "." 以外の1文字にしてください: "${ch}"`);
    if (!/^#[0-9a-fA-F]{6}$/.test(p?.color ?? "")) problems.push(`パレット "${ch}" の色は #rrggbb で書いてください`);
  }
  for (const [key, s] of Object.entries(f.sprites!)) {
    if (!Array.isArray(s?.frames) || s.frames.length < 1 || s.frames.length > 2) {
      problems.push(`${key}: frames は1コマか2コマにしてください`);
      continue;
    }
    if (s.anim !== undefined && !["breathe", "float", "none"].includes(s.anim)) problems.push(`${key}: anim が違います`);
    s.frames.forEach((rows, i) => {
      if (!Array.isArray(rows) || rows.length > SPRITE_SIZE) problems.push(`${key} の${i + 1}コマ目: 行は${SPRITE_SIZE}行までです`);
      rows.forEach((row, y) => {
        if (typeof row !== "string" || row.length !== SPRITE_SIZE) {
          problems.push(`${key} の${i + 1}コマ目 ${y + 1}行目: ${SPRITE_SIZE}文字にしてください`);
          return;
        }
        for (const ch of row) if (ch !== TRANSPARENT && !(ch in f.palette!)) problems.push(`${key} の${i + 1}コマ目 ${y + 1}行目: パレットにない文字 "${ch}"`);
      });
    });
  }
  return problems;
}

/** 人が読める形の JSON にする（1行の絵が1行になる。Git で差分が見やすい） */
export function serializeSpriteFile(file: SpriteFile): string {
  return JSON.stringify(file, null, 2) + "\n";
}

/** 16行にそろえる（足りない分は上に透明の行を足す。描く場所で使う） */
export function padToFull(sprite: Sprite): string[] {
  const blank = TRANSPARENT.repeat(SPRITE_SIZE);
  return [...Array.from({ length: Math.max(0, SPRITE_SIZE - sprite.length) }, () => blank), ...sprite];
}

const frame2Cache = new WeakMap<Sprite, Sprite>();

/** 2コマ目を自動で作る */
export function makeSecondFrame(sprite: Sprite, anim: AnimKind = "breathe"): Sprite {
  if (anim === "none") return sprite;
  const hit = frame2Cache.get(sprite);
  if (hit) return hit;
  const h = sprite.length;
  const w = sprite[0]?.length ?? SPRITE_SIZE;
  const blank = TRANSPARENT.repeat(w);
  const rows = [...sprite];
  const painted = rows.map((r) => /[^.]/.test(r));
  const top = painted.indexOf(true);
  const bottom = painted.lastIndexOf(true);
  let out: string[];
  if (top < 0) out = rows;
  else if (anim === "float") {
    // 全体を1ドット下げる（いちばん下が切れないよう、下に余白がないときは上げる）
    out = bottom < h - 1 ? [blank, ...rows.slice(0, h - 1)] : [...rows.slice(1), blank];
  } else {
    // 上から6割（頭と胴）を1ドット下げ、足元はそのまま。境目は上の絵を優先して重ねる
    const cut = top + Math.max(1, Math.floor((bottom - top + 1) * 0.6));
    out = rows.map((r, y) => {
      if (y > cut) return r;
      const upper = y === 0 ? blank : rows[y - 1]!;
      if (y < cut) return upper;
      return [...r].map((ch, x) => (upper[x] !== TRANSPARENT ? upper[x]! : ch)).join("");
    });
  }
  frame2Cache.set(sprite, out);
  return out;
}

/** 絵の2コマ目。描いたものがなければ自動で作る */
export function secondFrameOf(entry: SpriteEntry): Sprite {
  return entry.frames[1] ?? makeSecondFrame(entry.frames[0]!, entry.anim);
}
