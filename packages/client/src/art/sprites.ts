// カードの絵（16×16 のドット絵）。絵は data/sprites.json にあり、ドット絵エディタ（packages/sprite-editor）で直す。
// 1文字が1ドットで、色はパレットで決める。"." は透明。外部の素材は使わず、ここで描いたものだけを使う
import raw from "../../../../data/sprites.json";
import { secondFrameOf, validateSpriteFile, type Sprite, type SpriteFile } from "./spriteData.js";

export type { Sprite } from "./spriteData.js";

const problems = validateSpriteFile(raw);
if (problems.length > 0) throw new Error(`data/sprites.json に誤りがあります:\n${problems.join("\n")}`);
const file = raw as SpriteFile;

/** 文字 → 色 */
export const PALETTE: Record<string, string> = Object.fromEntries(Object.entries(file.palette).map(([ch, p]) => [ch, p.color]));

/** 絵のキー（英雄は heroId、それ以外はカードID。砦・集落は fort・village、スタンプは stamp_<id>）で1コマ目を引く */
export function spriteByKey(key: string): Sprite | null {
  return file.sprites[key]?.frames[0] ?? null;
}

/** カードの絵。英雄は heroId で引く（レベルが違っても同じ絵）。見つからなければ null */
export function spriteFor(defId: string, heroId?: string): Sprite | null {
  return spriteByKey(heroId ?? defId);
}

/** カードの2コマ目（敵と場に出した英雄のアニメーション）。描いたものがなければ自動で作る */
export function frame2For(defId: string, heroId?: string): Sprite | null {
  const entry = file.sprites[heroId ?? defId];
  return entry ? secondFrameOf(entry) : null;
}

export const fortSprite: Sprite = spriteByKey("fort") ?? [];
export const villageSprite: Sprite = spriteByKey("village") ?? [];
