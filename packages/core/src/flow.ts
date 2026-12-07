// 自動進行：手番の終了、敵の進軍、次の手番、勝敗（設計書 2.4、仕様書 5.1・5.4・7章）
import { type Ctx, currentPlayer, drawCards, forgetEnemy, isFreshlyFrozen } from "./context.js";
import { enqueueEffect, processNextEffect } from "./effects.js";
import type { CardInstance, GameResult, GameState, Rank } from "./types.js";

/** プレイヤーの操作が必要になるまで、または入力待ち・終了まで進める */
export function advance(ctx: Ctx): void {
  const s = ctx.s;
  for (;;) {
    if (s.result) {
      s.step = { kind: "finished" };
      s.pending = null;
      s.effectQueue = [];
      return;
    }
    if (s.pending) return;
    if (s.effectQueue.length > 0) {
      processNextEffect(ctx);
      continue;
    }
    const step = s.step;
    switch (step.kind) {
      case "chooseAction":
      case "village":
      case "battle":
      case "afterBattle":
      case "finished":
        return;
      case "turnEnd": {
        endTurn(ctx);
        if (step.defeated) s.roundDefeats += 1;
        // 進軍の時機：手番ごと、またはラウンドの最後の手番の後（仕様書 5.4）
        const perTurn = s.config.marchTiming === "turn";
        if (!perTurn && s.currentPlayer < s.players.length - 1) {
          s.step = { kind: "nextTurn" };
          break;
        }
        const turns = perTurn ? 1 : s.players.length;
        const need = s.config.marchSkip === "all" ? turns : s.config.marchSkip === "two" ? Math.min(2, turns) : 1;
        const skip = s.config.marchSkip === "none" ? false : s.roundDefeats >= need;
        s.roundDefeats = 0;
        // 魔物が1体もいないときは、倒した直後でも必ず補充する（選べる行動がなくなるため）
        if (skip && s.route.some((r) => r.length > 0)) {
          // 敵を撃破したので進軍しない
          ctx.events.push({ type: "marchSkipped", playerId: currentPlayer(s).id });
          s.step = { kind: "nextTurn" };
        } else {
          s.step = { kind: "march", phase: "move" };
        }
        break;
      }
      case "march":
        if (step.phase === "move") {
          moveEnemies(ctx);
          s.step = { kind: "march", phase: "onMarch" };
        } else if (step.phase === "onMarch") {
          queueOnMarch(ctx);
          s.step = { kind: "march", phase: "reveal" };
        } else {
          revealEnemy(ctx);
          s.step = { kind: "nextTurn" };
        }
        break;
      case "nextTurn":
        s.currentPlayer = (s.currentPlayer + 1) % s.players.length;
        s.turnCount += 1;
        s.step = { kind: "chooseAction" };
        ctx.events.push({ type: "turnStarted", playerId: currentPlayer(s).id, turnCount: s.turnCount });
        // 手番の冒頭に進軍ルートが空なら、1体補充する（選べる行動がなくなるため）
        if (s.route.every((r) => r.length === 0)) revealEnemy(ctx);
        break;
    }
  }
}

/** 手番の終了処理（仕様書 5.1） */
function endTurn(ctx: Ctx): void {
  const s = ctx.s;
  const p = currentPlayer(s);
  p.discard.push(...p.hand.splice(0), ...p.field.splice(0));
  s.turn = null;
  ctx.events.push({ type: "turnEnded", playerId: p.id });
  drawCards(ctx, p, s.config.handSize);
}

/**
 * 1マスに入れる敵は原則1体（仕様書 5.4）。マス from から集落に向かって、最初の空いたマスの番号を返す。
 * 空きがなければ -1（集落に着く）
 */
export function freeSquareFrom(route: GameState["route"], from: number): number {
  for (let i = Math.max(0, from); i < route.length; i++) if (route[i]!.length === 0) return i;
  return -1;
}

/**
 * 敵をマス from に置く。ふさがっていれば、空いたマスまで進めて置く。空きがなければ集落に着く（arriveAtVillage）。
 * 置いたマスの番号を返す（着いたときは -1）
 */
export function placeOnRoute(ctx: Ctx, card: CardInstance, from: number): number {
  const at = freeSquareFrom(ctx.s.route, from);
  if (at < 0) arriveAtVillage(ctx, card);
  else ctx.s.route[at]!.push(card);
  return at;
}

/** 敵が集落に着く（仕様書 5.4 の2）。ボスなら敗北。それ以外は侵攻力の分だけ耐久値を減らし、0以下なら敗北 */
export function arriveAtVillage(ctx: Ctx, enemy: CardInstance): void {
  const s = ctx.s;
  if (s.result) return;
  const def = ctx.reg.enemy(enemy.defId);
  if (def.isBoss) {
    ctx.events.push({ type: "enemyArrived", uid: enemy.uid, defId: enemy.defId, damage: 0, villageHp: s.villageHp });
    endGame(ctx, "lose", "bossArrived");
    return;
  }
  const damage = def.invasion ?? 0;
  s.villageHp -= damage;
  s.trash.push(enemy);
  delete s.enemyDamage[enemy.uid];
  forgetEnemy(s, enemy.uid);
  ctx.events.push({ type: "enemyArrived", uid: enemy.uid, defId: enemy.defId, damage, villageHp: s.villageHp });
  if (s.villageHp <= 0) endGame(ctx, "lose", "villageDestroyed");
}

/**
 * 移動と集落への到達（仕様書 5.4 の1・2）。疾走は2マス。
 * 1マスに1体まで：行き先がふさがっていれば、空いたマスまで進む（前の敵を飛び越える）。空きがなければ集落に着く。
 * 凍結したばかりの敵は動かず、凍結したまま「解けかけ」になる（次の手番も攻撃するとダメージ +2）。
 * 解けかけの敵は、凍結が解けて動く。
 */
function moveEnemies(ctx: Ctx): void {
  const s = ctx.s;
  const last = s.route.length - 1;
  const moves: { uid: string; from: number; to: number }[] = [];
  const arrived: CardInstance[] = [];
  const newRoute: typeof s.route = s.route.map(() => []);
  // 動かない敵（凍結したばかり）が先にマスをふさぐ
  s.route.forEach((square, i) => {
    for (const c of square) if (isFreshlyFrozen(s, c.uid)) newRoute[i]!.push(c);
  });
  // 集落に近いマスから順に処理する（到達の順番もその順）
  for (let i = last; i >= 0; i--) {
    for (const c of s.route[i] ?? []) {
      if (isFreshlyFrozen(s, c.uid)) continue;
      const steps = ctx.reg.enemy(c.defId).traits.includes("sprint") ? 2 : 1;
      const free = i + steps > last ? -1 : freeSquareFrom(newRoute, i + steps);
      const to = free < 0 ? Math.max(last + 1, i + steps) : free;
      moves.push({ uid: c.uid, from: i, to });
      if (free < 0) arrived.push(c);
      else newRoute[free]!.push(c);
    }
  }
  s.route = newRoute;
  if (moves.length > 0) ctx.events.push({ type: "enemyMoved", moves });
  // 解けかけの敵は凍結が解け、動かなかった敵は解けかけになる
  s.frozen = s.frozen.filter((u) => !s.thawing.includes(u));
  s.thawing = [...s.frozen];

  for (const enemy of arrived) {
    arriveAtVillage(ctx, enemy);
    if (s.result) return;
  }
}

/** 進軍時の能力を、集落に近い敵から順にキューに積む（仕様書 5.4 の3） */
function queueOnMarch(ctx: Ctx): void {
  const s = ctx.s;
  for (let i = s.route.length - 1; i >= 0; i--) {
    for (const c of s.route[i] ?? []) {
      const def = ctx.reg.enemy(c.defId);
      // 動かなかった（凍結したばかりだった）敵は、進軍時の能力も使わない
      if (def.onMarch && !s.frozen.includes(c.uid)) enqueueEffect(ctx, def.onMarch, c.uid, null);
    }
  }
}

/** 公開（仕様書 5.4 の4）。1マス目がふさがっていれば、空いたマスまで進めて置く。空きがなければ集落に着く（公開時の能力は使わない） */
function revealEnemy(ctx: Ctx): void {
  const s = ctx.s;
  const card = s.enemyDeck.shift();
  if (!card) return;
  if (s.route.length === 0) throw new Error("進軍ルートがありません");
  ctx.events.push({ type: "enemyRevealed", uid: card.uid, defId: card.defId });
  if (placeOnRoute(ctx, card, 0) < 0) return;
  const def = ctx.reg.enemy(card.defId);
  if (def.onReveal) enqueueEffect(ctx, def.onReveal, card.uid, null);
}

/** 勝敗を決める（仕様書 7章） */
export function endGame(ctx: Ctx, outcome: "win" | "lose", reason: GameResult["reason"]): void {
  const s = ctx.s;
  const result = computeResult(s, outcome, reason);
  s.result = result;
  s.step = { kind: "finished" };
  s.pending = null;
  s.effectQueue = [];
  ctx.events.push({ type: "gameEnded", result: JSON.parse(JSON.stringify(result)) as GameResult });
}

const TITLES = ["英雄王", "聖騎士", "勇者", "見習い"];

/** 1人あたりの手番数（全員の手番の合計を人数で割り、切り上げ） */
export function turnsPerPlayer(s: GameState): number {
  return Math.ceil(s.turnCount / Math.max(1, s.players.length));
}

/**
 * 勝ったときの評価。目安（rankTurns）があれば速さで決め、集落の耐久値が半分を切っていたら1つ下げる。
 * 目安がないステージは、集落の耐久値で決める（8割以上 S、5割以上 A）
 */
export function winRank(s: GameState): Rank {
  const ratio = s.villageHp / s.config.villageHp;
  const par = s.config.rankTurns;
  if (!par) return ratio >= 0.8 ? "S" : ratio >= 0.5 ? "A" : "B";
  const t = turnsPerPlayer(s);
  const order: Rank[] = ["S", "A", "B"];
  let i = t <= par.S ? 0 : t <= par.A ? 1 : 2;
  if (ratio < 0.5) i = Math.min(2, i + 1);
  return order[i]!;
}

export function computeResult(s: GameState, outcome: "win" | "lose", reason: GameResult["reason"]): GameResult {
  const rank = outcome === "win" ? winRank(s) : "C";
  const mvp: string[] = [];
  const titles: Record<string, string> = {};
  if (s.players.length >= 2) {
    const best = Math.max(...s.players.map((p) => p.totalExp));
    const top = s.players.filter((p) => p.totalExp === best);
    const bestKills = Math.max(...top.map((p) => p.kills));
    for (const p of top) if (p.kills === bestKills) mvp.push(p.id);
    for (const p of s.players) {
      const rankIndex = s.players.filter((q) => q.totalExp > p.totalExp).length;
      titles[p.id] = TITLES[rankIndex] ?? TITLES[TITLES.length - 1]!;
    }
  }
  return { outcome, reason, rank, villageHp: Math.max(0, s.villageHp), mvp, titles };
}
