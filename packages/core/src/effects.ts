// 村効果・敵の能力の処理（設計書 2.6、仕様書 5.5）
import { type Ctx, drawCards, playerById } from "./context.js";
import { randomInt } from "./rng.js";
import { arriveAtVillage, freeSquareFrom } from "./flow.js";
import { targetCandidates } from "./rules.js";
import type { CardInstance, Effect, QueuedEffect } from "./types.js";

type Result = "done" | "waiting";
type Handler<K extends Effect["kind"]> = (ctx: Ctx, effect: Extract<Effect, { kind: K }>, q: QueuedEffect) => Result;

/** 効果をキューの末尾に積む（multi は分解する） */
export function enqueueEffect(ctx: Ctx, effect: Effect, sourceUid: string, ownerId: string | null): void {
  for (const e of flatten(effect)) ctx.s.effectQueue.push({ effect: e, sourceUid, ownerId });
}

function flatten(effect: Effect): Effect[] {
  return effect.kind === "multi" ? effect.effects.flatMap(flatten) : [effect];
}

function owner(ctx: Ctx, q: QueuedEffect) {
  if (!q.ownerId) throw new Error(`効果 ${q.effect.kind} には使用者が必要です`);
  return playerById(ctx.s, q.ownerId);
}

const handlers: { [K in Effect["kind"]]: Handler<K> } = {
  draw(ctx, e, q) {
    drawCards(ctx, owner(ctx, q), e.count);
    return "done";
  },

  drawPack(ctx, _e, q) {
    const p = owner(ctx, q);
    const all = [...p.field, ...p.hand];
    const src = all.find((c) => c.uid === q.sourceUid);
    if (!src) return "done";
    const def = ctx.reg.get(src.defId);
    if (def.type !== "hero") return "done";
    const n = all.filter((c) => {
      const d = ctx.reg.get(c.defId);
      return c.uid !== src.uid && d.type === "hero" && d.heroId === def.heroId;
    }).length;
    drawCards(ctx, p, n);
    return "done";
  },

  gold(ctx, e) {
    if (ctx.s.turn?.action === "village") ctx.s.turn.bonusGold += e.amount;
    return "done";
  },

  exp(ctx, e, q) {
    const p = owner(ctx, q);
    p.exp += e.amount;
    p.totalExp += e.amount;
    ctx.events.push({ type: "expGained", playerId: p.id, amount: e.amount });
    return "done";
  },

  trash(ctx, e, q) {
    const p = owner(ctx, q);
    if (p.hand.length === 0 && p.discard.length === 0) return "done";
    ctx.s.pending = { kind: "trash", playerId: p.id, max: e.count };
    return "waiting";
  },

  multi(ctx, e, q) {
    // enqueueEffect で分解済みのため通常は来ないが、念のため先頭に展開する
    ctx.s.effectQueue.unshift(...e.effects.map((effect) => ({ ...q, effect })));
    return "done";
  },

  discardHand(ctx, e) {
    const s = ctx.s;
    // "random"：手札のある誰か1人をランダムに選ぶ（手番順による不公平をなくす）
    const holders = s.players.filter((p) => p.hand.length > 0);
    const pick = e.target === "random" && holders.length > 0 ? holders[randomInt(s, holders.length)] : undefined;
    const targets = e.target === "all" ? s.players : pick ? [pick] : [];
    const requests = targets
      .filter((p) => p.hand.length > 0)
      .map((p) => ({ playerId: p.id, count: Math.min(e.count, p.hand.length), done: false }));
    if (requests.length === 0) return "done";
    s.pending = { kind: "discard", requests };
    return "waiting";
  },

  freeze(ctx, e, q) {
    return askTarget(ctx, e, q, "freeze");
  },

  push(ctx, e, q) {
    return askTarget(ctx, e, q, "push");
  },

  rally(ctx, _e, q) {
    const s = ctx.s;
    const last = s.route.length - 1;
    const moves: { uid: string; from: number; to: number }[] = [];
    // 集落に近いマスから順に1マス進める。公開された本人と、5マス目の敵は動かない。
    // 1マスに1体まで：行き先がふさがっていれば空いたマスまで進み、空きがなければ集落に着く
    const arrived: CardInstance[] = [];
    for (let i = last - 1; i >= 0; i--) {
      const square = s.route[i]!;
      const go = square.filter((c) => c.uid !== q.sourceUid);
      s.route[i] = square.filter((c) => c.uid === q.sourceUid);
      for (const c of go) {
        const to = freeSquareFrom(s.route, i + 1);
        moves.push({ uid: c.uid, from: i, to: to < 0 ? last + 1 : to });
        if (to < 0) arrived.push(c);
        else s.route[to]!.push(c);
      }
    }
    s.frozen = [];
    s.thawing = [];
    if (moves.length > 0) ctx.events.push({ type: "enemyMoved", moves });
    for (const c of arrived) {
      arriveAtVillage(ctx, c);
      if (s.result) break;
    }
    return "done";
  },

  addCurse(ctx, e) {
    const s = ctx.s;
    for (let i = 0; i < e.count; i++) {
      for (const p of s.players) {
        const curse = s.village.curses.shift();
        if (!curse) return "done";
        p.discard.push(curse);
        ctx.events.push({ type: "curseAdded", playerId: p.id, uid: curse.uid });
      }
    }
    return "done";
  },
};

/** 凍結・後退の対象を選ばせる。count が2以上なら、残りの分をキューの先頭に積む */
function askTarget(ctx: Ctx, e: { count: number }, q: QueuedEffect, mode: "freeze" | "push"): Result {
  const p = owner(ctx, q);
  const uids = targetCandidates(ctx.s, ctx.reg, mode);
  if (uids.length === 0) return "done";
  for (let i = 1; i < e.count; i++) ctx.s.effectQueue.unshift({ ...q, effect: { kind: mode, count: 1 } });
  ctx.s.pending = { kind: "target", playerId: p.id, mode, uids };
  return "waiting";
}

/** キューの先頭の効果を1つ処理する。入力待ちになったら "waiting" */
export function processNextEffect(ctx: Ctx): Result {
  const q = ctx.s.effectQueue.shift();
  if (!q) return "done";
  const handler = handlers[q.effect.kind] as Handler<Effect["kind"]>;
  const result = handler(ctx, q.effect, q);
  ctx.events.push({ type: "effectResolved", playerId: q.ownerId, sourceUid: q.sourceUid, effect: structuredCloneEffect(q.effect) });
  return result;
}

/** イベントに draft を混ぜないための複製 */
function structuredCloneEffect(e: Effect): Effect {
  return JSON.parse(JSON.stringify(e)) as Effect;
}
