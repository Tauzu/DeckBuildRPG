import type { Action } from "@deckbuild/core";
import { describe, expect, it } from "vitest";
import { type GuideUi, isAttackTarget, nextStep, planBattle } from "../src/components/tutorialGuide.js";
import { type GameUpdate, LocalConnection } from "../src/connection.js";
import { reg } from "../src/store.js";

let n = 0;
const card = (defId: string) => ({ uid: `u${n++}`, defId });

function fakeUpdate(handIds: string[], enemyId: string): GameUpdate {
  const enemy = card(enemyId);
  return {
    view: {
      viewerId: "me",
      players: [{ id: "me", hand: handIds.map(card), field: [], discard: [] }],
      route: [[enemy]],
      step: { kind: "chooseAction" },
      turn: null,
      result: null,
      config: { freeHeroSlots: 1, bossHp: 10, enemyHpBonus: 0, heroIds: ["knight", "mage"] },
      enemyDamage: {},
      frozen: [],
    },
    legal: { waitingForMe: true, selection: null, options: [{ action: { type: "chooseBattle", targetUid: enemy.uid }, reason: null }] },
  } as unknown as GameUpdate;
}
const enemyOf = (u: GameUpdate) => u.view.route[0]![0]!.uid;
const none: GuideUi = { selectedWeapon: null, classChangeFor: null };

describe("攻め方の見積もり", () => {
  it("若者1人（物理1）ではゴブリン（生命力3）を倒せない。騎士なら倒せる", () => {
    const weak = fakeUpdate(["hero_youth_0", "food_bread"], "enemy_goblin");
    expect(planBattle(weak, enemyOf(weak))).toMatchObject({ damage: 1, kills: false });
    const strong = fakeUpdate(["hero_knight_1"], "enemy_goblin");
    expect(planBattle(strong, enemyOf(strong))).toMatchObject({ damage: 3, kills: true });
  });

  it("2人目は食料がないと出せない", () => {
    const u = fakeUpdate(["hero_youth_0", "hero_youth_0"], "enemy_goblin");
    expect(planBattle(u, enemyOf(u))!.damage).toBe(1);
    const fed = fakeUpdate(["hero_youth_0", "hero_youth_0", "food_bread"], "enemy_goblin");
    expect(planBattle(fed, enemyOf(fed))!.damage).toBe(2);
  });

  it("倒せるなら、使うカードはいちばん少なくする", () => {
    const u = fakeUpdate(["hero_youth_0", "food_bread", "weapon_club", "hero_knight_1"], "enemy_goblin");
    expect(planBattle(u, enemyOf(u))).toMatchObject({ cost: 1, heroes: [u.view.players[0]!.hand![3]!.uid], equips: [] });
  });

  it("残り生命力で判定する", () => {
    const u = fakeUpdate(["hero_youth_0"], "enemy_goblin");
    expect(isAttackTarget(u, enemyOf(u))).toBe(false);
    (u.view.enemyDamage as Record<string, number>)[enemyOf(u)] = 2;
    expect(isAttackTarget(u, enemyOf(u))).toBe(true);
  });
});

describe("次の一手（行動の選択）", () => {
  it("勝てる敵がいれば、その敵を指す", () => {
    const u = fakeUpdate(["hero_knight_1"], "enemy_goblin");
    expect(nextStep(u, none)).toMatchObject({ key: "attack", target: `card:${enemyOf(u)}` });
  });
  it("勝てなければ集落を指す", () => {
    expect(nextStep(fakeUpdate(["hero_youth_0"], "enemy_goblin"), none)).toMatchObject({ key: "cantWin", target: "visit" });
  });
  it("ボスは少しでも削れるなら攻め、削れないなら集落へ", () => {
    expect(nextStep(fakeUpdate(["hero_youth_0"], "enemy_goblin_chief"), none)).toMatchObject({ key: "boss", params: { hp: 10 } });
    expect(nextStep(fakeUpdate(["food_bread"], "enemy_goblin_chief"), none)).toMatchObject({ key: "cantWin" });
  });
  it("選べない敵は指さない", () => {
    const u = fakeUpdate(["hero_knight_1"], "enemy_goblin");
    (u.legal.options[0] as { reason: unknown }).reason = "blocked";
    expect(nextStep(u, none)).toMatchObject({ target: "visit" });
  });
  it("自分の入力待ちでなければ、何も指さない", () => {
    const u = fakeUpdate(["hero_knight_1"], "enemy_goblin");
    (u.legal as { waitingForMe: boolean }).waitingForMe = false;
    expect(nextStep(u, none)).toBeNull();
  });
});

/** 案内された所だけを押して最後まで遊ぶ。押せない所を指したら失敗にする */
function follow(seed: number) {
  const stage = reg.stages.find((s) => s.tutorial)!;
  const conn = new LocalConnection(seed, "テスト", reg, stage.id);
  const ui: GuideUi = { selectedWeapon: null, classChangeFor: null };
  const keys: string[] = [];
  while (!conn.current().view.result && keys.length < 400) {
    const u = conn.current();
    const step = nextStep(u, ui);
    if (!step) throw new Error(`案内がない（${u.view.step.kind}）`);
    keys.push(step.key);
    const [kind, id = ""] = step.target.split(/:(.*)/s);
    const can = (a: Action) => u.legal.options.some((o) => !o.reason && JSON.stringify(o.action) === JSON.stringify(a));
    let action: Action | null = null;
    if (kind === "visit") action = { type: "chooseVillage" };
    else if (kind === "endVisit") action = { type: "endVisit" };
    else if (kind === "confirm") action = { type: "confirmAttack" };
    else if (kind === "cancel") action = { type: "cancelAction" };
    else if (kind === "endTurn") action = { type: "finishBattle" };
    else if (kind === "stack") action = { type: "buy", stackId: id };
    else if (kind === "class") action = { type: "changeClass", uid: ui.classChangeFor!, heroId: id };
    else if (kind === "grow") {
      const level: Action = { type: "levelUp", uid: id };
      if (can(level)) action = level;
      else ui.classChangeFor = id;
    } else if (step.key === "attack" || step.key === "boss") action = { type: "chooseBattle", targetUid: id };
    else if (step.key === "playFood" || step.key === "playFoodBoss") action = { type: "playFood", uid: id };
    else if (step.key === "playHero" || step.key === "playHeroMore") action = { type: "playHero", uid: id };
    else if (step.key === "weapon") ui.selectedWeapon = id;
    else if (step.key === "equip") action = { type: "equip", weaponUid: ui.selectedWeapon!, heroUid: id };
    if (!action) continue;
    if (!can(action)) throw new Error(`できない操作を案内した：${step.key} ${JSON.stringify(action)}`);
    conn.send(action);
    ui.selectedWeapon = null;
    ui.classChangeFor = null;
  }
  return { result: conn.current().view.result, turns: conn.current().view.turnCount, keys };
}

describe("案内どおりに押すだけで進む", () => {
  it("本番のチュートリアル（決まったシード）に勝てる", () => {
    const seed = reg.stages.find((s) => s.tutorial)!.fixedSeed!;
    const r = follow(seed);
    expect(r.result?.outcome).toBe("win");
  });
  it("本番の並びで、買い物・武器・食料・成長・ボスをひととおり、覚えやすい順に体験できる", () => {
    const { keys } = follow(reg.stages.find((s) => s.tutorial)!.fixedSeed!);
    const first = (key: string) => keys.indexOf(key);
    for (const key of ["buyHero", "weapon", "playFood", "playHeroMore", "grow", "growClass", "cantWin", "boss"]) expect(keys, key).toContain(key);
    // 食料は、武器で戦う手番を終えてから、食料だけを新しく覚える。ボスより前に体験する
    expect(first("buyHero")).toBeLessThan(first("weapon"));
    expect(first("weapon")).toBeLessThan(first("after"));
    expect(first("after")).toBeLessThan(first("playFood"));
    expect(first("playFood")).toBeLessThan(first("boss"));
    expect(keys.slice(first("playFood"), first("playFood") + 3)).toEqual(["playFood", "playHeroMore", "battleKill"]);
  });
  it("ほかの並びでも、できない操作を案内せずに勝てる", () => {
    const lost = Array.from({ length: 6 }, (_, i) => i + 1).filter((seed) => follow(seed).result?.outcome !== "win");
    expect(lost).toEqual([]);
    // 何ゲームも通すので、混んだ環境でも時間切れにしない
  }, 30_000);
});
