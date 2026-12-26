import { describe, expect, it } from "vitest";
import { anyDefeatable, canDefeat, maxDamageVs } from "../src/components/tutorialGuide.js";
import { reg } from "../src/store.js";
import type { GameUpdate } from "../src/connection.js";

let n = 0;
const card = (defId: string) => ({ uid: `u${n++}`, defId });

function fakeUpdate(handIds: string[], enemyId: string): GameUpdate {
  const enemy = card(enemyId);
  return {
    view: {
      viewerId: "me",
      players: [{ id: "me", hand: handIds.map(card), field: [] }],
      route: [[enemy]],
      config: { freeHeroSlots: 1, bossHp: 10, enemyHpBonus: 0 },
      enemyDamage: {},
      frozen: [],
    },
    legal: { options: [{ action: { type: "chooseBattle", targetUid: enemy.uid }, reason: null }] },
  } as unknown as GameUpdate;
}

describe("チュートリアルの勝敗判定", () => {
  it("若者1人（物理1）ではゴブリン（生命力3）を倒せない", () => {
    const u = fakeUpdate(["hero_youth_0", "food_bread"], "enemy_goblin");
    expect(maxDamageVs(u, reg.enemy("enemy_goblin"))).toBe(1);
    expect(anyDefeatable(u)).toBe(false);
  });

  it("騎士（物理3）ならゴブリンを倒せる", () => {
    const u = fakeUpdate(["hero_knight_1"], "enemy_goblin");
    expect(anyDefeatable(u)).toBe(true);
  });

  it("食料がないと2人目は出せない", () => {
    const u = fakeUpdate(["hero_youth_0", "hero_youth_0"], "enemy_goblin");
    expect(maxDamageVs(u, reg.enemy("enemy_goblin"))).toBe(1);
    const u2 = fakeUpdate(["hero_youth_0", "hero_youth_0", "food_bread", "hero_knight_1"], "enemy_goblin");
    expect(maxDamageVs(u2, reg.enemy("enemy_goblin"))).toBe(4);
  });

  it("canDefeat は敵の残り生命力で判定する", () => {
    const u = fakeUpdate(["hero_youth_0"], "enemy_goblin");
    const uid = u.view.route[0]![0]!.uid;
    expect(canDefeat(u, uid)).toBe(false);
    (u.view.enemyDamage as Record<string, number>)[uid] = 2;
    expect(canDefeat(u, uid)).toBe(true);
  });
});
