// GoatCounter から前日（日本時間）の数を集め、Markdown のまとめを出力する（収益化ロードマップ：統計の自動化）
// 使い方：GOATCOUNTER_TOKEN=... node scripts/stats-report.mjs [YYYY-MM-DD]  （日付を省くと日本時間の前日）
//         GOATCOUNTER_TOKEN=... node scripts/stats-report.mjs --after YYYY-MM-DD  （その次の日から前日までを1日ずつ。最大14日）
//         新しい日がなければ何も出力しない。Actions の実行は数時間遅れることがあるので、毎朝これで抜けと重なりを防ぐ
// 出力：標準出力に Markdown。GitHub Actions がこれを Issue にコメントする（.github/workflows/stats.yml）
import { pathToFileURL } from "node:url";

const SITE = process.env.GOATCOUNTER_SITE ?? "https://foodie-quest.goatcounter.com";
const JST = 9 * 60 * 60 * 1000;

/** 日本時間のその日の 0時〜24時を、UTC の ISO 文字列で返す */
export function jstDayRange(day) {
  const start = new Date(Date.parse(`${day}T00:00:00Z`) - JST);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: start.toISOString().replace(".000", ""), end: end.toISOString().replace(".000", "") };
}

/** 日本時間の前日（YYYY-MM-DD） */
export function yesterdayJst(now = Date.now()) {
  return new Date(now + JST - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** after の次の日から until までの日付（YYYY-MM-DD）。多すぎるときは新しい方から max 日 */
export function daysAfter(after, until, max = 14) {
  const DAY = 24 * 60 * 60 * 1000;
  const days = [];
  for (let t = Date.parse(`${after}T00:00:00Z`) + DAY; t <= Date.parse(`${until}T00:00:00Z`); t += DAY) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days.slice(-max);
}

/** Issue のコメント本文から、いちばん新しく書いた日（### YYYY-MM-DD）。なければ null */
export function lastReportedDay(bodies) {
  let last = null;
  for (const b of bodies) {
    for (const m of b.matchAll(/^### (\d{4}-\d{2}-\d{2})/gm)) if (!last || m[1] > last) last = m[1];
  }
  return last;
}

/** stats/hits の行から、開いた・遊び始めた・最後まで遊んだ の数をまとめる */
export function summarize(hits) {
  const s = { open: 0, start: 0, startSolo: 0, startOnline: 0, finish: 0, win: 0, lose: 0, stages: {}, tutorialTurns: {} };
  for (const h of hits) {
    const path = h.path.replace(/^\//, "");
    const n = h.count ?? 0;
    if (!h.event && path === "") s.open += n;
    const parts = path.split("/");
    if (parts[0] === "start") {
      s.start += n;
      if (parts[1] === "solo") s.startSolo += n;
      else s.startOnline += n;
      const stage = parts[2] ?? "?";
      s.stages[stage] ??= { start: 0, win: 0, lose: 0 };
      s.stages[stage].start += n;
    } else if (parts[0] === "tutorial" && parts[1] === "turn") {
      s.tutorialTurns[parts[2]] = (s.tutorialTurns[parts[2]] ?? 0) + n;
    } else if (parts[0] === "finish") {
      s.finish += n;
      const stage = parts[2] ?? "?";
      s.stages[stage] ??= { start: 0, win: 0, lose: 0 };
      if (parts[4] === "win") {
        s.win += n;
        s.stages[stage].win += n;
      } else {
        s.lose += n;
        s.stages[stage].lose += n;
      }
    }
  }
  return s;
}

/** まとめを Markdown にする。total は stats/total の結果（取れなければ null）、notes は書き添えること */
export function toMarkdown(day, s, refs, total = null, notes = []) {
  const lines = [
    `### ${day}（日本時間）`,
    "",
    ...(total ? [`全体：${total.total} 人（うち出来事 ${total.total_events}）`, ""] : []),
    "| 開いた | 遊び始めた（1人 / 協力） | 最後まで遊んだ（勝ち / 負け） |",
    "|---|---|---|",
    `| ${s.open} | ${s.start}（${s.startSolo} / ${s.startOnline}） | ${s.finish}（${s.win} / ${s.lose}） |`,
  ];
  const stages = Object.entries(s.stages).sort(([a], [b]) => a.localeCompare(b));
  if (stages.length > 0) {
    lines.push("", "| ステージ | 遊び始めた | 勝ち | 負け |", "|---|---|---|---|");
    for (const [id, v] of stages) lines.push(`| ${id} | ${v.start} | ${v.win} | ${v.lose} |`);
  }
  // 1手番目は「遊び始めた」と同じなので、送っていない
  const turns = Object.entries(s.tutorialTurns).sort(([a], [b]) => a - b);
  if (turns.length > 0) lines.push("", "チュートリアルで着いた手番：" + turns.map(([t, n]) => `${t}手番 ${n}人`).join("、"));
  if (refs && refs.length > 0) {
    lines.push("", "どこから来たか：" + refs.map((r) => `${r.name || "（直接）"} ${r.count}`).join("、"));
  }
  for (const n of notes) lines.push("", `※ ${n}`);
  lines.push("", "数は GoatCounter の「人数」（同じ人の重複は数えない）。");
  return lines.join("\n");
}

async function api(path, params, token) {
  const url = new URL(`${SITE}/api/v0/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  if (!res.ok) {
    const err = new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function main() {
  const token = process.env.GOATCOUNTER_TOKEN;
  if (!token) throw new Error("GOATCOUNTER_TOKEN がありません");
  const args = process.argv.slice(2);
  const i = args.indexOf("--after");
  const days = i >= 0 && args[i + 1] ? daysAfter(args[i + 1], yesterdayJst()) : [args[0] ?? yesterdayJst()];
  const parts = [];
  for (const day of days) parts.push(await report(day, token));
  if (parts.length > 0) console.log(parts.join("\n\n---\n\n"));
}

/** その日（日本時間）のまとめの Markdown */
async function report(day, token) {
  const { start, end } = jstDayRange(day);
  const notes = [];
  // 全体の人数（ページと出来事の合計）
  let total = null;
  try {
    total = await api("stats/total", { start, end }, token);
  } catch (e) {
    if (e.status !== 404) throw e;
    notes.push("全体の人数：GoatCounter が not found を返した（この日のデータがないと思われる）");
  }
  // 出来事のパスは数十種類なので、1回（最大100件）で足りる
  let hits = [];
  try {
    const r = await api("stats/hits", { start, end, limit: 100 }, token);
    hits = r.hits ?? [];
    if (r.more) notes.push("100件を超えたので、残りは数えていない");
  } catch (e) {
    if (e.status !== 404) throw e;
    notes.push("ページ・出来事ごとの数：GoatCounter が not found を返した（この日のデータがないと思われる）");
  }
  let refs = [];
  try {
    refs = (await api("stats/toprefs", { start, end, limit: 10 }, token)).stats ?? [];
  } catch (e) {
    notes.push(`どこから来たか：取れなかった（${e.message}）`);
  }
  return toMarkdown(day, summarize(hits), refs, total, notes);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
