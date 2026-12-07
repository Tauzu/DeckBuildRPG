// スタンプの絵（16×16 のドット絵。data/sprites.json の stamp_<id>）。送れる一覧は、サーバーの STAMP_IDS（packages/server/src/protocol.ts）と同じ
import type { Sprite } from "./sprites.js";
import { spriteByKey, spriteFor } from "./sprites.js";

const own = (id: string): Sprite => spriteByKey(`stamp_${id}`) ?? [];

/** 一覧に出す順番（4列。顔を多めに）。sword は、カードの絵を使う */
export const STAMPS: { id: string; label: string; sprite: Sprite }[] = [
  { id: "smile", label: "うれしい", sprite: own("smile") },
  { id: "laugh", label: "わはは", sprite: own("laugh") },
  { id: "wink", label: "ありがとう", sprite: own("wink") },
  { id: "smug", label: "ドヤ", sprite: own("smug") },
  { id: "angry", label: "おこ", sprite: own("angry") },
  { id: "shock", label: "やばい", sprite: own("shock") },
  { id: "cry", label: "ざんねん", sprite: own("cry") },
  { id: "think", label: "うーん", sprite: own("think") },
  { id: "heart", label: "いいね", sprite: own("heart") },
  { id: "star", label: "すごい", sprite: own("star") },
  { id: "fire", label: "ナイス", sprite: own("fire") },
  { id: "sword", label: "がんばろう", sprite: spriteFor("weapon_sword") ?? own("heart") },
];

export function stampSprite(id: string): Sprite | null {
  return STAMPS.find((s) => s.id === id)?.sprite ?? null;
}
