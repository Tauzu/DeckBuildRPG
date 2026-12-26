// チュートリアルの案内判定：今の手札で敵を倒せるかを実際に計算して、次の一手を出し分ける
import { calcDamage, enemyHp, equippedAttack, type Attacker, type EnemyDef, type HeroDef, type WeaponDef } from "@deckbuild/core";
import type { GameUpdate } from "../connection.js";
import { reg } from "../store.js";

/**
 * 今の手札＋場で、その敵に与えられる最大ダメージの見積もり。
 * 食料で増える枠、英雄の選び方、武器の割り当てを総当たりする（チュートリアルの手札は小さい）。
 * カードを引く効果は数えない（引けばさらに増えることがある）。
 */
export function maxDamageVs(u: GameUpdate, enemy: EnemyDef): number {
  const { view } = u;
  const me = view.players.find((p) => p.id === view.viewerId)!;
  const cards = [...(me.hand ?? []), ...me.field];
  const heroes = cards.filter((c) => reg.get(c.defId).type === "hero");
  const weapons = cards.filter((c) => reg.get(c.defId).type === "weapon");
  const foodSlots = cards.reduce((sum, c) => {
    const d = reg.get(c.defId);
    return sum + (d.type === "food" ? d.food : 0);
  }, 0);
  const slots = view.config.freeHeroSlots + foodSlots;
  const goldTotal = cards.reduce((sum, c) => sum + reg.get(c.defId).gold, 0);
  const solo: Attacker[] = weapons
    .map((c) => reg.weapon(c.defId))
    .filter((w) => w.ability?.kind === "solo")
    .map((w) => ({ physical: w.physical, magic: w.magic }));

  let best = calcDamage(solo, enemy).total;
  const heroDefs = heroes.map((c) => reg.hero(c.defId));
  const weaponDefs = weapons.map((c) => reg.weapon(c.defId)).filter((w) => w.ability?.kind !== "solo");

  // 英雄の部分集合（枠の数まで）と武器の割り当てを総当たり
  const subsets: HeroDef[][] = [[]];
  for (const h of heroDefs) {
    for (let i = subsets.length - 1; i >= 0; i--) {
      if (subsets[i]!.length < slots) subsets.push([...subsets[i]!, h]);
    }
  }
  for (const subset of subsets) {
    if (subset.length === 0) continue;
    const assign = (idx: number, used: Set<number>, attackers: Attacker[]) => {
      if (idx === subset.length) {
        const total = calcDamage([...attackers, ...solo], enemy).total;
        if (total > best) best = total;
        return;
      }
      const hero = subset[idx]!;
      const pack = heroDefs.filter((h) => h !== hero && h.heroId === hero.heroId).length;
      const mk = (w: WeaponDef | null) => {
        const a = equippedAttack(hero, w, pack);
        if (hero.goldAttackDiv > 0) a.physical += Math.floor(goldTotal / hero.goldAttackDiv);
        return a;
      };
      assign(idx + 1, used, [...attackers, mk(null)]);
      weaponDefs.forEach((w, wi) => {
        if (used.has(wi)) return;
        used.add(wi);
        assign(idx + 1, used, [...attackers, mk(w)]);
        used.delete(wi);
      });
    };
    assign(0, new Set(), []);
  }
  return best;
}

/** その敵を今の手札で倒せるか（ボスは残り生命力、凍結ボーナス込み） */
export function canDefeat(u: GameUpdate, enemyUid: string): boolean {
  const { view } = u;
  const target = view.route.flat().find((c) => c.uid === enemyUid);
  if (!target) return false;
  const def = reg.enemy(target.defId);
  const hp = enemyHp(view, def) - (view.enemyDamage[enemyUid] ?? 0);
  const dmg = maxDamageVs(u, def);
  const frozenBonus = dmg > 0 && view.frozen.includes(enemyUid) ? 2 : 0;
  return dmg + frozenBonus >= hp;
}

/**
 * 案内で攻撃を勧める敵か（選べて、倒せる。ボスはダメージが残るので、少しでも削れればよい）。
 * 案内の文・敵の明るさ・集落ボタンの明るさは、食い違わないようにすべてこれで決める
 */
export function isAttackTarget(u: GameUpdate, enemyUid: string): boolean {
  const opt = u.legal.options.find((o) => o.action.type === "chooseBattle" && o.action.targetUid === enemyUid);
  if (!opt || opt.reason) return false;
  const card = u.view.route.flat().find((c) => c.uid === enemyUid);
  if (!card) return false;
  const def = reg.enemy(card.defId);
  return def.isBoss ? maxDamageVs(u, def) > 0 : canDefeat(u, enemyUid);
}

/** 攻撃を勧める敵が1体でもいるか */
export function hasAttackTarget(u: GameUpdate): boolean {
  return u.view.route.flat().some((c) => isAttackTarget(u, c.uid));
}

/** この手札の英雄を、今レベルアップ・転職させられるか（ボタンが手札に付くので、暗くしない） */
export function canGrow(u: GameUpdate, uid: string): boolean {
  return u.legal.options.some((o) => (o.action.type === "levelUp" || o.action.type === "changeClass") && o.action.uid === uid && !o.reason);
}
