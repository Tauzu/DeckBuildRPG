// チュートリアルの案内（企画書 12.3）。画面全体を暗くして、次に押す1か所だけを明るく見せ、横に短い説明を出す。
// 暗い所も押せる（操作は自由。押したあとは、その盤面に合わせて案内し直す）
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { reg, useStore } from "../store.js";
import { touchText } from "../text.js";
import { t } from "../i18n.js";
import { nextStep } from "./tutorialGuide.js";

/** 手番が変わったとき、敵の進軍などを見せてから暗くするまでの時間（ミリ秒） */
const TURN_DELAY = 1900;
const PAD = 6;
const GAP = 14;

/** 案内つきで遊んでいるか（チュートリアルで、案内を消していない） */
export function useGuided(): boolean {
  const stageId = useStore((s) => s.update?.view.config.stageId);
  const hide = useStore((s) => s.hideHints);
  return !!stageId && !!reg.stage(stageId).tutorial && !hide;
}

/** 案内を消したあとに、もう一度出すためのボタン */
export function TutorialToggle() {
  const update = useStore((s) => s.update)!;
  const hide = useStore((s) => s.hideHints);
  const setHide = useStore((s) => s.setHideHints);
  if (!hide || !reg.stage(update.view.config.stageId).tutorial || update.view.result) return null;
  return (
    <div className="tutorial-show">
      <button type="button" className="ghost mini" onClick={() => setHide(false)}>
        {t("tut.show")}
      </button>
    </div>
  );
}

export function TutorialHint() {
  const update = useStore((s) => s.update)!;
  const selectedWeapon = useStore((s) => s.selectedWeapon);
  const classChangeFor = useStore((s) => s.classChangeFor);
  const setHide = useStore((s) => s.setHideHints);
  const guided = useGuided();
  const holeRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  const turn = update.view.turnCount;
  const [readyTurn, setReadyTurn] = useState(turn);
  useEffect(() => {
    const timer = setTimeout(() => setReadyTurn(turn), TURN_DELAY);
    return () => clearTimeout(timer);
  }, [turn]);

  const show = guided && readyTurn === turn;
  const step = useMemo(() => (show ? nextStep(update, { selectedWeapon, classChangeFor }) : null), [show, update, selectedWeapon, classChangeFor]);
  const target = step?.target;

  // 対象の位置に穴と吹き出しを合わせ続ける（スクロールやカードの動きに追従する）
  useLayoutEffect(() => {
    if (!target) return;
    let frame = 0;
    let scrolled = false;
    let last = "";
    const place = () => {
      frame = requestAnimationFrame(place);
      const hole = holeRef.current;
      const tip = tipRef.current;
      const el = document.querySelector<HTMLElement>(`[data-guide="${CSS.escape(target)}"]`);
      if (!hole || !tip) return;
      hole.hidden = tip.hidden = !el;
      if (!el) return;
      if (!scrolled) {
        scrolled = true;
        revealTarget(el);
      }
      const r = el.getBoundingClientRect();
      const now = [r.left, r.top, r.width, r.height, tip.offsetWidth, tip.offsetHeight, innerWidth, innerHeight].map(Math.round).join();
      if (now === last) return;
      last = now;
      Object.assign(hole.style, { left: `${r.left - PAD}px`, top: `${r.top - PAD}px`, width: `${r.width + PAD * 2}px`, height: `${r.height + PAD * 2}px` });
      const h = tip.offsetHeight;
      const w = tip.offsetWidth;
      const below = r.bottom + PAD + GAP;
      const above = r.top - PAD - GAP - h;
      const top = below + h <= innerHeight - 4 ? below : above >= 4 ? above : innerHeight - h - 4;
      const left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
      Object.assign(tip.style, { left: `${left}px`, top: `${top}px` });
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [target]);

  if (!step) return null;
  return (
    <>
      <div ref={holeRef} className="guide-hole" aria-hidden="true" hidden />
      <div ref={tipRef} className="guide-tip panel" role="status" hidden>
        <p>{touchText(t(`tut.${step.key}`, step.params))}</p>
        <button type="button" className="guide-tip-off" onClick={() => setHide(true)}>
          {t("tut.hide")}
        </button>
      </div>
    </>
  );
}

/** 対象が画面の外や、上に固定した欄の下、場・手札の欄の横にはみ出した所にあれば、見える所まで動かす */
function revealTarget(el: HTMLElement) {
  const sticky = document.querySelector(".game-sticky");
  if (sticky?.contains(el)) return;
  const r = el.getBoundingClientRect();
  const top = sticky?.getBoundingClientRect().bottom ?? 0;
  if (r.top < top + PAD || r.bottom > innerHeight - PAD || r.left < 0 || r.right > innerWidth) {
    el.scrollIntoView({ block: "center", inline: "center" });
  } else {
    // 画面の中でも、横にスクロールする欄（場・手札）からはみ出していることがある。見えていれば何も動かない
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}
