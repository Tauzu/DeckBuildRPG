// 結果の共有（収益化ロードマップ 5.2）：SNSに貼りやすい短い文を作る
import { getLang, t } from "./i18n.js";

export interface ShareResultInput {
  win: boolean;
  stageName: string;
  danger: number;
  rank: string;
  turnsPerPlayer: number;
  players: number;
}

/** 共有文のリンク先。日本語はPLiCy、英語はitch.io（告知の方針と同じ） */
export function shareUrl(lang: string = getLang()): string {
  return lang === "ja" ? "https://plicy.net/GamePlay/245137" : "https://tauzu.itch.io/foodie-quest";
}

export function shareResultText(input: ShareResultInput, url: string = shareUrl()): string {
  return t("result.shareText", {
    stage: input.stageName,
    danger: input.danger > 0 ? t("result.dangerSuffix", { n: input.danger }) : "",
    outcome: t(input.win ? "result.win" : "result.lose"),
    rank: input.rank,
    turns: input.turnsPerPlayer,
    players: input.players,
    url,
  });
}
