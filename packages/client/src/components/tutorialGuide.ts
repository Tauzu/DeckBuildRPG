// チュートリアルの案内：今の盤面から「次に押してほしい1か所」を決める（表示は TutorialHint）
import { calcDamage, enemyHp, equippedAttack, type Action, type HeroDef, type WeaponDef } from "@deckbuild/core";
import type { GameUpdate } from "../connection.js";
import { reg } from "../store.js";

export type GuideKey =
  | "start"
  | "cantWin"
  | "attack"
  | "boss"
  | "buyHero"
  | "buyWeapon"
  | "endVisit"
  | "endVisitNone"
  | "grow"
  | "growClass"
  | "playFood"
  | "playFoodBoss"
  | "playHero"
  | "playHeroMore"
  | "weapon"
  | "equip"
  | "battleKill"
  | "battleBoss"
  | "battleCant"
  | "after";

/** 次の一手。target は、画面の部品に付けた data-guide の値 */
export interface GuideStep {
  key: GuideKey;
  target: string;
  params?: Record<string, string | number>;
}

/** 画面だけが持つ、選びかけの状態 */
export interface GuideUi {
  selectedWeapon: string | null;
  classChangeFor: string | null;
}

interface BattlePlan {
  damage: number;
  kills: boolean;
  /** これから出す手札の英雄 */
  heroes: string[];
  /** 英雄の uid → これから持たせる手札の武器の uid */
  equips: [hero: string, weapon: string][];
  /** 使うカードの枚数（少ないほど分かりやすい） */
  cost: number;
}

const viewer = (u: GameUpdate) => u.view.players.find((p) => p.id === u.view.viewerId)!;
const allowed = (u: GameUpdate, pred: (a: Action) => boolean) => u.legal.options.some((o) => !o.reason && pred(o.action));

/**
 * その敵への攻め方を総当たりで決める。倒せるなら最も少ない枚数で、倒せないなら最も大きなダメージで。
 * すでに場に出したカードはそのまま使う。カードを引く効果と、英雄なしで使う武器は数えない（チュートリアルには出ない）
 */
export function planBattle(u: GameUpdate, enemyUid: string): BattlePlan | null {
  const { view } = u;
  const enemyCard = view.route.flat().find((c) => c.uid === enemyUid);
  if (!enemyCard) return null;
  const enemy = reg.enemy(enemyCard.defId);
  const hp = enemyHp(view, enemy) - (view.enemyDamage[enemyUid] ?? 0);
  const frozenBonus = view.frozen.includes(enemyUid) ? 2 : 0;
  const me = viewer(u);
  const hand = me.hand ?? [];
  const isType = (type: string) => (c: { defId: string }) => reg.get(c.defId).type === type;
  const food = (c: { defId: string }) => {
    const d = reg.get(c.defId);
    return d.type === "food" ? d.food : 0;
  };
  const equips = view.turn?.action === "battle" ? view.turn.equips : {};
  const fieldHeroes = me.field.filter(isType("hero"));
  const handHeroes = hand.filter(isType("hero"));
  const handWeapons = hand.filter(isType("weapon")).filter((c) => reg.weapon(c.defId).ability?.kind !== "solo");
  const handFoods = hand.map(food).filter((n) => n > 0).sort((a, b) => b - a);
  const gold = [...hand, ...me.field].reduce((sum, c) => sum + reg.get(c.defId).gold, 0);
  const slotsNow = view.config.freeHeroSlots + me.field.reduce((sum, c) => sum + food(c), 0);

  /** その人数を出すのに要る食料の枚数。足りなければ null */
  const foodsFor = (heroes: number): number | null => {
    let slots = slotsNow;
    let used = 0;
    while (slots < heroes) {
      const next = handFoods[used];
      if (next === undefined) return null;
      slots += next;
      used += 1;
    }
    return used;
  };

  let best: BattlePlan | null = null;
  const consider = (p: BattlePlan) => {
    const better =
      !best || (p.kills !== best.kills ? p.kills : p.kills || p.damage === best.damage ? p.cost < best.cost : p.damage > best.damage);
    if (better) best = p;
  };

  for (let bits = 0; bits < 1 << handHeroes.length; bits++) {
    // 同じカードは区別しない（前から順に使う組み合わせだけを試す）
    const redundant = handHeroes.some((c, i) => bits & (1 << i) && handHeroes.some((d, j) => j < i && d.defId === c.defId && !(bits & (1 << j))));
    if (redundant) continue;
    const added = handHeroes.filter((_, i) => bits & (1 << i));
    const party = [...fieldHeroes, ...added];
    const foods = foodsFor(party.length);
    if (party.length === 0 || foods === null) continue;
    const defs = party.map((c) => reg.hero(c.defId));
    const attack = (hero: HeroDef, weapon: WeaponDef | null) => {
      const a = equippedAttack(hero, weapon, defs.filter((d) => d !== hero && d.heroId === hero.heroId).length);
      if (hero.goldAttackDiv > 0) a.physical += Math.floor(gold / hero.goldAttackDiv);
      return a;
    };
    const assign = (i: number, attackers: ReturnType<typeof attack>[], pairs: [string, string][]) => {
      if (i === party.length) {
        const base = calcDamage(attackers, enemy).total;
        const damage = base > 0 ? base + frozenBonus : 0;
        consider({ damage, kills: damage >= hp, heroes: added.map((c) => c.uid), equips: pairs, cost: added.length + foods + pairs.length });
        return;
      }
      const card = party[i]!;
      const worn = equips[card.uid];
      if (worn) {
        const w = me.field.find((c) => c.uid === worn);
        assign(i + 1, [...attackers, attack(defs[i]!, w ? reg.weapon(w.defId) : null)], pairs);
        return;
      }
      assign(i + 1, [...attackers, attack(defs[i]!, null)], pairs);
      const tried = new Set<string>();
      for (const w of handWeapons) {
        if (tried.has(w.defId) || pairs.some(([, used]) => used === w.uid)) continue;
        tried.add(w.defId);
        assign(i + 1, [...attackers, attack(defs[i]!, reg.weapon(w.defId))], [...pairs, [card.uid, w.uid]]);
      }
    };
    assign(0, [], []);
  }
  return best;
}

/** 攻撃を勧める敵か（選べて、倒せる。ボスはダメージが残るので、少しでも削れればよい） */
export function isAttackTarget(u: GameUpdate, enemyUid: string): boolean {
  if (!allowed(u, (a) => a.type === "chooseBattle" && a.targetUid === enemyUid)) return false;
  const card = u.view.route.flat().find((c) => c.uid === enemyUid);
  const plan = planBattle(u, enemyUid);
  if (!card || !plan) return false;
  return reg.enemy(card.defId).isBoss ? plan.damage > 0 : plan.kills;
}

/** 次に押してほしい1か所。自分の入力待ちでないとき・ダイアログで選ぶときは null */
export function nextStep(u: GameUpdate, ui: GuideUi): GuideStep | null {
  const { view, legal } = u;
  if (view.result || !legal.waitingForMe || legal.selection) return null;
  switch (view.step.kind) {
    case "chooseAction": {
      // 集落に近い敵から順に、勝てる相手を探す
      const enemies = [...view.route].reverse().flat();
      const enemy = enemies.find((c) => isAttackTarget(u, c.uid));
      if (!enemy) return { key: enemies.length === 0 ? "start" : "cantWin", target: "visit" };
      if (!reg.enemy(enemy.defId).isBoss) return { key: "attack", target: `card:${enemy.uid}` };
      return { key: "boss", target: `card:${enemy.uid}`, params: { hp: view.config.bossHp - (view.enemyDamage[enemy.uid] ?? 0) } };
    }
    case "village":
      return growStep(u, ui) ?? buyStep(u) ?? { key: view.turn?.action === "village" && view.turn.spentGold > 0 ? "endVisit" : "endVisitNone", target: "endVisit" };
    case "battle":
      return battleStep(u, ui);
    case "afterBattle":
      return growStep(u, ui) ?? { key: "after", target: "endTurn" };
    default:
      return null;
  }
}

/** 見えている自分のカード（手札・場・捨て札）のうち、条件に合う枚数 */
function owned(u: GameUpdate, pred: (defId: string) => boolean): number {
  const me = viewer(u);
  return [...(me.hand ?? []), ...me.field, ...(me.discard ?? [])].filter((c) => pred(c.defId)).length;
}

const ownedHero = (u: GameUpdate, heroId: string) =>
  owned(u, (id) => {
    const d = reg.get(id);
    return d.type === "hero" && d.heroId === heroId;
  });

/** 経験値で育てられるなら育てる。レベルアップを先に、次に転職 */
function growStep(u: GameUpdate, ui: GuideUi): GuideStep | null {
  if (ui.classChangeFor) {
    const heroId = u.view.config.heroIds
      .filter((id) => allowed(u, (a) => a.type === "changeClass" && a.uid === ui.classChangeFor && a.heroId === id))
      .sort((a, b) => ownedHero(u, a) - ownedHero(u, b))[0];
    if (heroId) return { key: "growClass", target: `class:${heroId}` };
  }
  const grow = (type: "levelUp" | "changeClass") => {
    const a = u.legal.options.find((o) => o.action.type === type && !o.reason)?.action;
    return a && "uid" in a ? a.uid : null;
  };
  const uid = grow("levelUp") ?? grow("changeClass");
  return uid ? { key: "grow", target: `grow:${uid}` } : null;
}

/** 買い物のおすすめ：英雄 → しっかりした武器。安いカードは山札が薄まるので勧めない */
function buyStep(u: GameUpdate): GuideStep | null {
  const stacks = Object.entries(u.view.village.stacks)
    .filter(([id, st]) => st.top && allowed(u, (a) => a.type === "buy" && a.stackId === id))
    .map(([id, st]) => ({ id, def: reg.get(st.top!.defId) }))
    .sort((a, b) => (b.def.cost ?? 0) - (a.def.cost ?? 0));
  const params = { gold: u.info.gold };
  const count = (d: (typeof stacks)[number]["def"]) => (d.type === "hero" ? ownedHero(u, d.heroId) : 0);
  const hero = stacks.filter((s) => s.def.type === "hero").sort((a, b) => (b.def.cost ?? 0) - (a.def.cost ?? 0) || count(a.def) - count(b.def))[0];
  if (hero) return { key: "buyHero", target: `stack:${hero.id}`, params };
  const weapon = stacks.find((s) => s.def.type === "weapon" && (s.def.cost ?? 0) >= 3 && owned(u, (id) => id === s.def.id) < 2);
  return weapon ? { key: "buyWeapon", target: `stack:${weapon.id}`, params } : null;
}

/** 戦闘：食料 → 英雄 → 武器の順に、攻め方のとおりに1枚ずつ案内する */
function battleStep(u: GameUpdate, ui: GuideUi): GuideStep {
  const p = u.info.preview;
  if (p && p.prevDamage + p.total >= p.hp) return { key: "battleKill", target: "confirm" };
  const targetUid = u.view.turn?.action === "battle" ? u.view.turn.targetUid : "";
  const target = u.view.route.flat().find((c) => c.uid === targetUid);
  const boss = !!target && reg.enemy(target.defId).isBoss;
  const plan = planBattle(u, targetUid);
  if (!plan || !(boss ? plan.damage > 0 : plan.kills)) {
    return { key: "battleCant", target: allowed(u, (a) => a.type === "cancelAction") ? "cancel" : "confirm" };
  }
  const hero = plan.heroes[0];
  if (hero) {
    const fed = viewer(u).field.some((c) => reg.get(c.defId).type === "food");
    if (u.info.slots.left > 0) return { key: fed ? "playHeroMore" : "playHero", target: `card:${hero}` };
    const foods = (viewer(u).hand ?? [])
      .map((c) => ({ uid: c.uid, def: reg.get(c.defId) }))
      .flatMap((c) => (c.def.type === "food" ? [{ uid: c.uid, food: c.def.food }] : []))
      .sort((a, b) => b.food - a.food);
    if (foods[0]) return { key: boss ? "playFoodBoss" : "playFood", target: `card:${foods[0].uid}` };
  }
  // 武器をもう選んでいるなら、それを持たせる英雄を先に案内する
  const pair = plan.equips.find(([, w]) => w === ui.selectedWeapon) ?? plan.equips[0];
  if (pair) return pair[1] === ui.selectedWeapon ? { key: "equip", target: `card:${pair[0]}` } : { key: "weapon", target: `card:${pair[1]}` };
  return { key: "battleBoss", target: "confirm" };
}
