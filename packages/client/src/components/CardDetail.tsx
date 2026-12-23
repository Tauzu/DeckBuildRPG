// カードを大きく見せる（スマートフォンでは長押し、パソコンでは右クリック）
import { reg, useStore } from "../store.js";
import { touchText } from "../text.js";
import { Card } from "./Card.js";
import { t } from "../i18n.js";

export function CardDetail() {
  const detail = useStore((s) => s.detail);
  const close = useStore((s) => s.showDetail);
  if (!detail) return null;
  const type = reg.get(detail.defId).type;
  return (
    <div className="overlay card-detail" role="dialog" aria-modal="true" aria-label={t("detail.label")} onClick={() => close(null)} onContextMenu={(e) => e.preventDefault()}>
      <div className="card-detail-body">
        <div className="card-detail-card">
          {/* 敵と英雄は、場と同じく絵を2コマで動かす */}
          <Card defId={detail.defId} hp={detail.hp} damage={detail.damage} animated={(type === "enemy" || type === "hero") && !detail.frozen} />
        </div>
        {detail.tip && <p className="card-detail-tip">{touchText(detail.tip)}</p>}
        <button type="button" className="primary" onClick={() => close(null)}>
          {t("detail.close")}
        </button>
      </div>
    </div>
  );
}
