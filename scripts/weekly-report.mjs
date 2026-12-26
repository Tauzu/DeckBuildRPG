// Issue「毎日の数」のコメントを集めて、直近7日と、その前の7日を比べる Markdown を出力する（docs/週次改善.md）
// 使い方：node scripts/weekly-report.mjs [最後の日 YYYY-MM-DD]  （省くと日本時間の前日まで）
// 公開リポジトリの Issue を読むだけなので、鍵は要らない（GITHUB_TOKEN があれば使う）
import { pathToFileURL } from "node:url";
import { yesterdayJst } from "./stats-report.mjs";

const REPO = process.env.GITHUB_REPOSITORY ?? "Tauzu/DeckBuildRPG";
const ISSUE = process.env.STATS_ISSUE ?? "1";
const DAY = 24 * 60 * 60 * 1000;
/** これより少ない人数の割合は、たまたまの上下が大きい */
const ENOUGH = 30;

/** コメントの本文から、日ごとの数を読む。同じ日が2回あれば、あとの方を使う */
export function parseDays(bodies) {
  const days = new Map();
  for (const body of bodies) {
    for (const part of body.replaceAll("\r\n", "\n").split(/^(?=### \d{4}-\d{2}-\d{2})/m)) {
      const day = /^### (\d{4}-\d{2}-\d{2})/.exec(part)?.[1];
      const row = /^\| (\d+) \| (\d+)（(\d+) \/ (\d+)） \| (\d+)（(\d+) \/ (\d+)） \|$/m.exec(part);
      if (!day || !row) continue;
      const [open, start, solo, online, finish, win, lose] = row.slice(1).map(Number);
      const stages = {};
      for (const m of part.matchAll(/^\| (\w+) \| (\d+) \| (\d+) \| (\d+) \|$/gm)) stages[m[1]] = { start: +m[2], win: +m[3], lose: +m[4] };
      const turns = {};
      const reached = /^チュートリアルで着いた手番：(.+)$/m.exec(part)?.[1] ?? "";
      for (const m of reached.matchAll(/(\d+)手番 (\d+)人/g)) turns[m[1]] = +m[2];
      const refs = {};
      const from = /^どこから来たか：(.+)$/m.exec(part)?.[1] ?? "";
      for (const m of from.split("、")) {
        const r = /^(.+) (\d+)$/.exec(m);
        if (r) refs[r[1]] = +r[2];
      }
      days.set(day, { open, start, solo, online, finish, win, lose, stages, turns, refs });
    }
  }
  return days;
}

/** last までの7日を合計する。found は、記録のあった日数 */
export function sumWeek(days, last) {
  const s = { from: "", to: last, found: 0, open: 0, start: 0, solo: 0, online: 0, finish: 0, win: 0, lose: 0, stages: {}, turns: {}, refs: {} };
  for (let i = 6; i >= 0; i--) {
    const day = new Date(Date.parse(`${last}T00:00:00Z`) - i * DAY).toISOString().slice(0, 10);
    if (i === 6) s.from = day;
    const d = days.get(day);
    if (!d) continue;
    s.found += 1;
    for (const k of ["open", "start", "solo", "online", "finish", "win", "lose"]) s[k] += d[k];
    for (const [id, v] of Object.entries(d.stages)) {
      const t = (s.stages[id] ??= { start: 0, win: 0, lose: 0 });
      for (const k of ["start", "win", "lose"]) t[k] += v[k];
    }
    for (const [k, v] of Object.entries(d.turns)) s.turns[k] = (s.turns[k] ?? 0) + v;
    for (const [k, v] of Object.entries(d.refs)) s.refs[k] = (s.refs[k] ?? 0) + v;
  }
  return s;
}

const rate = (n, of) => (of > 0 ? `${Math.round((n / of) * 100)}%（${n}/${of}）` : "—");

export function weekMarkdown(now, before) {
  const tut = (w) => w.stages.tutorial ?? { start: 0, win: 0, lose: 0 };
  const lines = [
    `### 週のまとめ（${now.from} 〜 ${now.to}）`,
    "",
    "| | この7日 | 前の7日 |",
    "|---|---|---|",
    `| 開いた | ${now.open} | ${before.open} |`,
    `| 遊び始めた（1人 / 協力） | ${now.start}（${now.solo} / ${now.online}） | ${before.start}（${before.solo} / ${before.online}） |`,
    `| チュートリアルのクリア率 | ${rate(tut(now).win, tut(now).start)} | ${rate(tut(before).win, tut(before).start)} |`,
    `| 最後まで遊んだ割合（全ステージ） | ${rate(now.finish, now.start)} | ${rate(before.finish, before.start)} |`,
    `| 記録のあった日数 | ${now.found} | ${before.found} |`,
  ];
  const turns = Object.entries(now.turns).sort(([a], [b]) => a - b);
  if (turns.length > 0) lines.push("", `チュートリアルで着いた手番：${turns.map(([t, n]) => `${t}手番 ${n}人`).join("、")}`);
  const stages = Object.entries(now.stages).sort(([a], [b]) => a.localeCompare(b));
  if (stages.length > 0) {
    lines.push("", "| ステージ | 遊び始めた | 勝ち | 負け |", "|---|---|---|---|");
    for (const [id, v] of stages) lines.push(`| ${id} | ${v.start} | ${v.win} | ${v.lose} |`);
  }
  const refs = Object.entries(now.refs).sort(([, a], [, b]) => b - a);
  if (refs.length > 0) lines.push("", "どこから来たか：" + refs.map(([k, v]) => `${k} ${v}`).join("、"));
  if (tut(now).start < ENOUGH) lines.push("", `※ チュートリアルを始めた人が ${ENOUGH} 人より少ない。割合はたまたまの上下が大きいので、これだけで良し悪しを決めない`);
  lines.push("", "人数は日ごとの合計（同じ人が別の日に来ると重ねて数える）。作者やテストの分も混ざることがある。");
  return lines.join("\n");
}

async function main() {
  const bodies = [];
  for (let page = 1; ; page++) {
    const headers = { Accept: "application/vnd.github+json", ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) };
    const res = await fetch(`https://api.github.com/repos/${REPO}/issues/${ISSUE}/comments?per_page=100&page=${page}`, { headers });
    if (!res.ok) throw new Error(`Issue を読めなかった：HTTP ${res.status}`);
    const list = await res.json();
    // 公開の Issue なので、自動のコメントだけを使う
    bodies.push(...list.filter((c) => c.user?.login === "github-actions[bot]").map((c) => c.body ?? ""));
    if (list.length < 100) break;
  }
  const last = process.argv[2] ?? yesterdayJst();
  const days = parseDays(bodies);
  const prev = new Date(Date.parse(`${last}T00:00:00Z`) - 7 * DAY).toISOString().slice(0, 10);
  console.log(weekMarkdown(sumWeek(days, last), sumWeek(days, prev)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
