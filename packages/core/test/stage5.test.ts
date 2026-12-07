import { describe, expect, it } from "vitest";
import { battlePreview, createGame, guardedUids, legalActions, timeoutAction } from "../src/index.js";
import { act, cards, confirmAndFinish, errorOf, hand, mutate, placeEnemy, players, reg, setHand, start, uidOf } from "./helpers.js";

/** 集落を訪れて何もせずに手番を終える */
function pass(s: ReturnType<typeof start>, playerId = "p1") {
  const a = act(s, playerId, { type: "chooseVillage" }).state;
  return act(a, playerId, { type: "endVisit" });
}

/** 氷術師を出して、対象の選択待ちにする */
function playFrost(s: ReturnType<typeof start>, heroDef: string) {
  const h = setHand(s, 0, [heroDef]);
  const v = act(h, "p1", { type: "chooseVillage" }).state;
  return act(v, "p1", { type: "playHero", uid: hand(v)[0]!.uid }).state;
}

function square(s: ReturnType<typeof start>, uid: string): number {
  return s.route.findIndex((sq) => sq.some((c) => c.uid === uid));
}

describe("凍結（仕様書 5.4・5.5）", () => {
  it("氷術師Lv2の村効果で敵を選んで凍結する。凍結した敵は次の進軍で動かず、その次の進軍で解けて動く", () => {
    const a = placeEnemy(start(), 1, "enemy_goblin");
    const b = placeEnemy(a.state, 2, "enemy_orc");
    let s = playFrost(b.state, "hero_frost_2");
    expect(s.pending).toMatchObject({ kind: "target", mode: "freeze" });
    expect(legalActions(s, "p1", reg).selection).toMatchObject({ kind: "target", mode: "freeze" });
    s = act(s, "p1", { type: "chooseTarget", targetUid: b.uid }).state;
    expect(s.pending).toBeNull();
    expect(s.frozen).toEqual([b.uid]);

    s = act(s, "p1", { type: "endVisit" }).state;
    expect(square(s, b.uid)).toBe(2); // 動かない
    expect(square(s, a.uid)).toBe(3); // 凍結していない敵は進む（2マス目は凍結した敵がふさいでいるので、飛び越える）
    // 1人でも次の手番に凍結中の敵を攻撃できるよう、進軍のあとも凍結は残る（解けかけ）
    expect(s.frozen).toEqual([b.uid]);
    expect(s.thawing).toEqual([b.uid]);

    s = pass(s).state;
    expect(square(s, b.uid)).toBe(3); // 解けて動く
    expect(s.frozen).toEqual([]);
    expect(s.thawing).toEqual([]);
  });

  it("解けかけの敵は凍結し直せる（次の進軍でまた動かない）", () => {
    const a = placeEnemy(start(), 1, "enemy_orc");
    const thawing = mutate(a.state, (d) => {
      d.frozen.push(a.uid);
      d.thawing.push(a.uid);
    });
    let s = playFrost(thawing, "hero_frost_2");
    s = act(s, "p1", { type: "chooseTarget", targetUid: a.uid }).state;
    expect(s.frozen).toEqual([a.uid]);
    expect(s.thawing).toEqual([]);
    s = act(s, "p1", { type: "endVisit" }).state;
    expect(square(s, a.uid)).toBe(1);
  });

  it("凍結中の敵は5マス目にいても集落に着かない", () => {
    const { state, uid } = placeEnemy(start(), 4, "enemy_orc");
    const frozen = mutate(state, (d) => {
      d.frozen.push(uid);
    });
    const r = pass(frozen).state;
    expect(r.villageHp).toBe(frozen.villageHp); // 集落に着かない
    expect(square(r, uid)).toBe(4);
  });

  it("ボスは凍結の対象にならない。対象がいなければ何も起きない", () => {
    const { state } = placeEnemy(start(), 2, "enemy_dragon");
    const s = playFrost(state, "hero_frost_2");
    expect(s.pending).toBeNull();
  });

  it("すでに凍結中の敵は選べない。選べない敵を指定するとエラー", () => {
    const a = placeEnemy(start(), 1, "enemy_goblin");
    const b = placeEnemy(a.state, 2, "enemy_wolf");
    const withFrozen = mutate(b.state, (d) => {
      d.frozen.push(a.uid);
    });
    const s = playFrost(withFrozen, "hero_frost_2");
    expect(errorOf(s, "p1", { type: "chooseTarget", targetUid: a.uid })).toBe("INVALID_SELECTION");
    expect(errorOf(s, "p1", { type: "chooseTarget", targetUid: "zzz" })).toBe("INVALID_SELECTION");
    expect(errorOf(s, "p1", { type: "endVisit" })).toBe("PENDING_INPUT");
  });

  it("時間切れのときは、選べる敵からランダムに選ぶ", () => {
    const { state, uid } = placeEnemy(start(), 2, "enemy_goblin");
    const s = playFrost(state, "hero_frost_2");
    expect(timeoutAction(s, "p1")).toEqual({ type: "chooseTarget", targetUid: uid });
  });
});

describe("後退（仕様書 5.5）", () => {
  it("氷術師Lv1の村効果で、敵を1マス戻す。1マス目の敵は選べない", () => {
    const a = placeEnemy(start(), 0, "enemy_goblin");
    const b = placeEnemy(a.state, 3, "enemy_orc");
    const s = playFrost(b.state, "hero_frost_1");
    expect(s.pending).toMatchObject({ kind: "target", mode: "push", uids: [b.uid] });
    const r = act(s, "p1", { type: "chooseTarget", targetUid: b.uid });
    expect(square(r.state, b.uid)).toBe(2);
    expect(r.events.find((e) => e.type === "enemyPushed")).toMatchObject({ uid: b.uid, from: 3, to: 2 });
  });

  it("氷術師Lv3は後退と凍結を続けて選ぶ", () => {
    const a = placeEnemy(start(), 2, "enemy_orc");
    let s = playFrost(a.state, "hero_frost_3");
    expect(s.pending).toMatchObject({ mode: "push" });
    s = act(s, "p1", { type: "chooseTarget", targetUid: a.uid }).state;
    expect(s.pending).toMatchObject({ mode: "freeze" });
    s = act(s, "p1", { type: "chooseTarget", targetUid: a.uid }).state;
    expect(square(s, a.uid)).toBe(1);
    expect(s.frozen).toEqual([a.uid]);
  });
});

describe("護衛（仕様書 5.3.3）", () => {
  it("護衛は1つ後ろのマスの敵と、同じマスの護衛を持たない敵を守る", () => {
    const g = placeEnemy(start(), 3, "enemy_frost_guard");
    const same = placeEnemy(g.state, 3, "enemy_goblin");
    const behind = placeEnemy(same.state, 2, "enemy_wolf");
    const far = placeEnemy(behind.state, 1, "enemy_skeleton");
    const front = placeEnemy(far.state, 4, "enemy_orc");
    const guarded = guardedUids(front.state, reg);
    expect(guarded.has(same.uid)).toBe(true);
    expect(guarded.has(behind.uid)).toBe(true);
    expect(guarded.has(g.uid)).toBe(false);
    expect(guarded.has(far.uid)).toBe(false);
    expect(guarded.has(front.uid)).toBe(false);
    expect(errorOf(front.state, "p1", { type: "chooseBattle", targetUid: same.uid })).toBe("GUARDED");
    expect(errorOf(front.state, "p1", { type: "chooseBattle", targetUid: g.uid })).toBeNull();
    expect(legalActions(front.state, "p1", reg).options.find((o) => o.action.type === "chooseBattle" && o.action.targetUid === behind.uid)?.reason).toBe(
      "GUARDED",
    );
  });

  it("同じマスの護衛同士は守り合わず、1つ後ろの護衛は前の護衛に守られる", () => {
    const a = placeEnemy(start(), 2, "enemy_frost_guard");
    const b = placeEnemy(a.state, 2, "enemy_frost_guard");
    const c = placeEnemy(b.state, 1, "enemy_frost_guard");
    const guarded = guardedUids(c.state, reg);
    expect(guarded.has(a.uid)).toBe(false);
    expect(guarded.has(b.uid)).toBe(false);
    expect(guarded.has(c.uid)).toBe(true);
  });

  it("護衛を倒すと、守られていた敵を選べるようになる", () => {
    const g = placeEnemy(start(), 3, "enemy_frost_guard");
    const e = placeEnemy(g.state, 3, "enemy_goblin");
    const h = setHand(e.state, 0, ["hero_knight_3", "food_bread", "weapon_axe"]);
    let s = act(h, "p1", { type: "chooseBattle", targetUid: g.uid }).state;
    s = act(s, "p1", { type: "playFood", uid: uidOf(hand(s), "food_bread") }).state;
    s = act(s, "p1", { type: "playHero", uid: uidOf(hand(s), "hero_knight_3") }).state;
    s = act(s, "p1", { type: "equip", weaponUid: uidOf(hand(s), "weapon_axe"), heroUid: s.players[0]!.field.find((c) => c.defId === "hero_knight_3")!.uid }).state;
    s = confirmAndFinish(s).state;
    expect(s.route.flat().some((c) => c.uid === g.uid)).toBe(false);
    expect(guardedUids(s, reg).has(e.uid)).toBe(false);
  });
});

describe("分裂（仕様書 5.3.3）と霜の杖（chill）", () => {
  function attack(s: ReturnType<typeof start>, targetUid: string, handIds: string[]) {
    let t = act(setHand(s, 0, handIds), "p1", { type: "chooseBattle", targetUid }).state;
    for (const defId of handIds) {
      const d = reg.get(defId);
      if (d.type === "food") t = act(t, "p1", { type: "playFood", uid: uidOf(hand(t), defId) }).state;
    }
    for (const defId of handIds) {
      if (reg.get(defId).type === "hero") t = act(t, "p1", { type: "playHero", uid: uidOf(hand(t), defId) }).state;
    }
    for (const defId of handIds) {
      if (reg.get(defId).type !== "weapon") continue;
      const hero = t.players[0]!.field.find((c) => reg.get(c.defId).type === "hero");
      t = act(t, "p1", { type: "equip", weaponUid: uidOf(hand(t), defId), heroUid: hero!.uid }).state;
    }
    return confirmAndFinish(t).state;
  }

  /** 攻撃を確定するところまで（進軍の前で止める） */
  function attackOnly(s: ReturnType<typeof start>, targetUid: string, heroDef: string, weaponDef?: string) {
    const ids = ["food_bread", heroDef, ...(weaponDef ? [weaponDef] : [])];
    let t = act(setHand(s, 0, ids), "p1", { type: "chooseBattle", targetUid }).state;
    t = act(t, "p1", { type: "playFood", uid: uidOf(hand(t), "food_bread") }).state;
    t = act(t, "p1", { type: "playHero", uid: uidOf(hand(t), heroDef) }).state;
    if (weaponDef) t = act(t, "p1", { type: "equip", weaponUid: uidOf(hand(t), weaponDef), heroUid: uidOf(t.players[0]!.field, heroDef) }).state;
    return act(t, "p1", { type: "confirmAttack" }).state;
  }

  it("スライムを倒すと、倒したマスとその1つ砦側のマスに小スライムが1体ずつ出る。倒せなかったときは出ない", () => {
    const slime = placeEnemy(start(), 3, "enemy_slime");
    const failed = attack(slime.state, slime.uid, ["hero_youth_0"]);
    expect(failed.route.flat().filter((c) => c.defId === "enemy_slimeling")).toHaveLength(0);
    const killed = attackOnly(slime.state, slime.uid, "hero_knight_3");
    expect(killed.route.flat().some((c) => c.uid === slime.uid)).toBe(false);
    const lings = (i: number) => killed.route[i]!.filter((c) => c.defId === "enemy_slimeling").length;
    expect([lings(2), lings(3)]).toEqual([1, 1]);
    expect(killed.route.flat().filter((c) => c.defId === "enemy_slimeling")).toHaveLength(2);
  });

  it("1マス目でスライムを倒すと、小スライムは1マス目と、空いている次のマスに出る（1マスに1体まで）", () => {
    const slime = placeEnemy(start(), 0, "enemy_slime");
    const other = placeEnemy(slime.state, 1, "enemy_goblin");
    const killed = attackOnly(other.state, slime.uid, "hero_knight_3");
    expect(killed.route.map((sq) => sq.map((c) => c.defId))).toEqual([["enemy_slimeling"], ["enemy_goblin"], ["enemy_slimeling"], [], []]);
  });

  it("凍結中の敵へのダメージは+2（ダメージが1以上のときだけ）", () => {
    const orc = placeEnemy(start(), 1, "enemy_orc");
    const frozen = mutate(orc.state, (d) => {
      d.frozen.push(orc.uid);
    });
    const b = act(setHand(frozen, 0, ["hero_knight_1", "food_bread"]), "p1", { type: "chooseBattle", targetUid: orc.uid }).state;
    const withHero = act(act(b, "p1", { type: "playFood", uid: uidOf(hand(b), "food_bread") }).state, "p1", {
      type: "playHero",
      uid: uidOf(hand(b), "hero_knight_1"),
    }).state;
    expect(battlePreview(withHero, reg)).toMatchObject({ total: 5, frozenBonus: 2 });
    const plain = act(setHand(orc.state, 0, ["hero_knight_1", "food_bread"]), "p1", { type: "chooseBattle", targetUid: orc.uid }).state;
    const p2 = act(act(plain, "p1", { type: "playFood", uid: uidOf(hand(plain), "food_bread") }).state, "p1", {
      type: "playHero",
      uid: uidOf(hand(plain), "hero_knight_1"),
    }).state;
    expect(battlePreview(p2, reg)).toMatchObject({ total: 3, frozenBonus: 0 });
  });

  it("小スライムは分裂しない。撃破すると経験値0", () => {
    const ling = placeEnemy(start(), 2, "enemy_slimeling");
    const s = attack(ling.state, ling.uid, ["hero_knight_1", "food_bread"]);
    expect(s.route.flat().some((c) => c.uid === ling.uid)).toBe(false);
    expect(s.route.flat().filter((c) => c.defId === "enemy_slimeling")).toHaveLength(0);
  });

  it("霜の杖：撃破したあと、ルート上の好きな敵1体を選んで凍結する（撃破後のレベルアップより先）", () => {
    const goblin = placeEnemy(start(), 1, "enemy_goblin");
    const orc = placeEnemy(goblin.state, 3, "enemy_orc");
    let s = attackOnly(orc.state, goblin.uid, "hero_mage_1", "weapon_frost");
    expect(s.route.flat().some((c) => c.uid === goblin.uid)).toBe(false);
    expect(s.pending).toMatchObject({ kind: "target", mode: "freeze", uids: [orc.uid] });
    s = act(s, "p1", { type: "chooseTarget", targetUid: orc.uid }).state;
    expect(s.frozen).toEqual([orc.uid]);
    if (s.step.kind === "afterBattle") s = act(s, "p1", { type: "finishBattle" }).state;
    expect(s.step.kind).not.toBe("battle");
  });

  it("霜の杖：撃破に失敗したときも、敵1体を選んで凍結する（狙った敵でもよい）", () => {
    const orc = placeEnemy(start(), 1, "enemy_orc");
    let s = attackOnly(orc.state, orc.uid, "hero_youth_0", "weapon_frost");
    expect(s.route.flat().some((c) => c.uid === orc.uid)).toBe(true);
    expect(s.pending).toMatchObject({ kind: "target", mode: "freeze" });
    s = act(s, "p1", { type: "chooseTarget", targetUid: orc.uid }).state;
    expect(square(s, orc.uid)).toBe(1); // 進軍しても凍結で動かない
  });

  it("霜の杖はボスを凍結できない（ボスしかいなければ何も起きない）", () => {
    const boss = placeEnemy(start(), 1, "enemy_dragon");
    const s = attackOnly(boss.state, boss.uid, "hero_mage_1", "weapon_frost");
    expect(s.pending?.kind).not.toBe("target");
    expect(s.frozen).toEqual([]);
  });
});

describe("疾走と号令", () => {
  it("雪狼は進軍で2マス進み、集落を超えると到達する", () => {
    const w = placeEnemy(start(), 1, "enemy_snow_wolf");
    const r = pass(w.state).state;
    expect(square(r, w.uid)).toBe(3);
    const near = placeEnemy(start(), 3, "enemy_snow_wolf");
    const r2 = pass(near.state);
    expect(r2.state.villageHp).toBe(near.state.villageHp - 2);
    expect(r2.state.route.flat().some((c) => c.uid === near.uid)).toBe(false);
  });

  it("雪の女王の公開時（号令）：他の敵が1マス進み、5マス目の敵は動かず、凍結が解ける", () => {
    const a = placeEnemy(start(), 0, "enemy_goblin");
    const b = placeEnemy(a.state, 3, "enemy_orc");
    const c = placeEnemy(b.state, 4, "enemy_wolf");
    const withQueen = mutate(c.state, (d) => {
      d.enemyDeck.unshift(...cards("enemy_snow_queen"));
      d.frozen.push(b.uid);
    });
    const r = pass(withQueen).state;
    // 進軍で a:0→1, b は凍結で3のまま, c:4→到達。その後の公開で女王が1マス目に出て、号令で他の敵が1つ進む
    const queen = r.route.flat().find((x) => x.defId === "enemy_snow_queen")!;
    expect(square(r, queen.uid)).toBe(0);
    expect(square(r, a.uid)).toBe(2);
    expect(square(r, b.uid)).toBe(4);
    expect(r.frozen).toEqual([]);
  });
});

describe("ステージ5「凍てつく峠」", () => {
  it("追加ステージなので、既定のステージはステージ4のまま", () => {
    expect(reg.defaultStageId).toBe("stage4");
    expect(reg.stages.at(-1)!.id).toBe("stage5");
  });

  it("1〜4人で始められ、英雄在庫は7束（盗賊の代わりに氷術師、民兵が加わる）", () => {
    for (const n of [1, 2, 3, 4]) {
      const s = createGame({ seed: 3, players: players(n), stageId: "stage5" }, reg).state;
      const heroStacks = Object.keys(s.village.stacks).filter((k) => k.startsWith("hero:"));
      expect(heroStacks).toHaveLength(7);
      expect(heroStacks).toContain("hero:frost");
      expect(heroStacks).not.toContain("hero:thief");
      expect(s.village.stacks["weapon_frost"]).toHaveLength(4);
      expect(s.enemyDeck.some((c) => c.defId === "enemy_snow_queen")).toBe(true);
    }
  });
});

describe("1マスに1体まで（仕様書 5.4）", () => {
  const ids = (s: ReturnType<typeof start>) => s.route.map((sq) => sq.map((c) => c.defId));

  it("進軍の行き先がふさがっていれば、空いたマスまで進む（凍結した敵を飛び越える）", () => {
    const a = placeEnemy(start(), 1, "enemy_goblin");
    const b = placeEnemy(a.state, 2, "enemy_orc");
    const s0 = mutate(b.state, (d) => {
      d.frozen.push(b.uid);
      d.enemyDeck = [];
    });
    const s = pass(s0).state;
    expect(square(s, b.uid)).toBe(2);
    expect(square(s, a.uid)).toBe(3);
  });

  it("空いたマスがなければ集落に着く", () => {
    let st = start();
    const uids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = placeEnemy(st, i, "enemy_goblin");
      st = r.state;
      uids.push(r.uid);
    }
    st = mutate(st, (d) => {
      d.frozen.push(uids[4]!, uids[3]!);
      d.enemyDeck = [];
    });
    const s = pass(st).state;
    // 4・5マス目は凍結で動かず、3マス目の敵は行き先がないので集落に着く
    expect(s.route.flat()).toHaveLength(4);
    expect(s.villageHp).toBe(st.villageHp - reg.enemy("enemy_goblin").invasion!);
    expect(square(s, uids[0]!)).toBe(1);
    expect(square(s, uids[1]!)).toBe(2);
  });

  it("公開した敵は、1マス目がふさがっていれば空いたマスに置く", () => {
    const a = placeEnemy(start(), 0, "enemy_goblin");
    const s0 = mutate(a.state, (d) => {
      d.frozen.push(a.uid);
      d.enemyDeck = cards("enemy_orc");
    });
    const s = pass(s0).state;
    expect(ids(s)).toEqual([["enemy_goblin"], ["enemy_orc"], [], [], []]);
  });

  it("後退：1つ砦側のマスがふさがっている敵は選べない", () => {
    const a = placeEnemy(start(), 1, "enemy_goblin");
    const b = placeEnemy(a.state, 2, "enemy_orc");
    const s = playFrost(b.state, "hero_frost_1");
    expect(s.pending).toMatchObject({ kind: "target", mode: "push", uids: [a.uid] });
  });
});
