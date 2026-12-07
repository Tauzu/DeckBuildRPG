// ドット絵エディタ（docs/ドット絵エディタ仕様書.md）。data/sprites.json を開いて直し、そのまま上書き保存する
import { defaultRegistry } from "@deckbuild/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  makeSecondFrame,
  serializeSpriteFile,
  TRANSPARENT,
  validateSpriteFile,
  type AnimKind,
  type SpriteEntry,
  type SpriteFile,
} from "../../client/src/art/spriteData.js";
import bundled from "../../../data/sprites.json";
import { ensurePermission, pickFile, readText, rememberedFile, supported, writeText } from "./fileAccess.js";
import { N, flipH, floodFill, freePaletteChars, getPixel, paletteUsage, setPixel, shift, toGrid, type Grid } from "./ops.js";

type Tool = "pen" | "eraser" | "fill" | "picker";

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "pen", label: "ペン", key: "B" },
  { id: "eraser", label: "消しゴム", key: "E" },
  { id: "fill", label: "塗りつぶし", key: "G" },
  { id: "picker", label: "スポイト", key: "I" },
];

const ANIMS: { id: AnimKind; label: string }[] = [
  { id: "breathe", label: "体を沈める" },
  { id: "float", label: "全体を上下" },
  { id: "none", label: "動かさない" },
];

// ---------------------------------------------------------------------------
// 名前と並び

const reg = defaultRegistry();

function labels(): Record<string, string> {
  const out: Record<string, string> = { fort: "砦", village: "集落", curse: "呪い" };
  for (const d of reg.all()) {
    if (d.type === "hero") out[d.heroId] ??= d.name;
    else out[d.id] = d.name;
  }
  return out;
}

const GROUPS: { title: string; test: (key: string, heroIds: Set<string>) => boolean }[] = [
  { title: "英雄", test: (k, h) => h.has(k) },
  { title: "敵", test: (k) => k.startsWith("enemy_") },
  { title: "武器", test: (k) => k.startsWith("weapon_") },
  { title: "食料", test: (k) => k.startsWith("food_") },
  { title: "スタンプ", test: (k) => k.startsWith("stamp_") },
  { title: "その他", test: () => true },
];

// ---------------------------------------------------------------------------
// 小さな絵

function SpriteSvg({ rows, palette, size, dim }: { rows: readonly string[]; palette: SpriteFile["palette"]; size: number; dim?: boolean }) {
  const top = N - rows.length;
  const rects: React.ReactNode[] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x]!;
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      if (ch !== TRANSPARENT) rects.push(<rect key={`${x}-${y}`} x={x} y={y + top} width={end - x} height={1} fill={palette[ch]?.color ?? "#f0f"} />);
      x = end;
    }
  });
  return (
    <svg viewBox={`0 0 ${N} ${N}`} width={size} height={size} shapeRendering="crispEdges" style={dim ? { opacity: 0.35 } : undefined}>
      {rects}
    </svg>
  );
}

// ---------------------------------------------------------------------------

interface History {
  undo: SpriteEntry[];
  redo: SpriteEntry[];
}

export function App() {
  const [handle, setHandle] = useState<FileSystemFileHandle | null>(null);
  const [remembered, setRemembered] = useState<FileSystemFileHandle | null>(null);
  const [file, setFile] = useState<SpriteFile | null>(null);
  const [key, setKey] = useState<string>("youth");
  const [frame, setFrame] = useState<0 | 1>(0);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>("k");
  const [onion, setOnion] = useState(true);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string>("");
  const [playing, setPlaying] = useState(true);
  const [tick, setTick] = useState(0);
  const [pngScale, setPngScale] = useState(8);
  const history = useRef<Record<string, History>>({});
  const drawing = useRef<{ erase: boolean; recorded: boolean } | null>(null);
  const names = useMemo(labels, []);
  const heroIds = useMemo(() => new Set(reg.all().flatMap((d) => (d.type === "hero" ? [d.heroId] : []))), []);

  useEffect(() => {
    void rememberedFile().then(setRemembered);
  }, []);

  // アニメーションの確認（ゲームと同じ 0.6 秒ごと）
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setTick((t) => t + 1), 600);
    return () => clearInterval(id);
  }, [playing]);

  // 保存していない変更があれば、閉じる前に確かめる
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.size > 0) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const open = async (h: FileSystemFileHandle) => {
    if (!(await ensurePermission(h))) {
      setMessage("ファイルを読み書きする許可がありません");
      return;
    }
    const parsed: unknown = JSON.parse(await readText(h));
    const problems = validateSpriteFile(parsed);
    if (problems.length > 0) {
      setMessage(`ファイルに誤りがあります：${problems.slice(0, 3).join(" / ")}`);
      return;
    }
    const f = parsed as SpriteFile;
    setHandle(h);
    setFile(f);
    setDirty(new Set());
    history.current = {};
    if (!f.sprites[key]) setKey(Object.keys(f.sprites)[0] ?? "");
    setMessage(`${h.name} を開きました（${Object.keys(f.sprites).length}枚）`);
  };

  const save = useCallback(async () => {
    if (!file) return;
    const problems = validateSpriteFile(file);
    if (problems.length > 0) {
      setMessage(`保存できません：${problems.slice(0, 3).join(" / ")}`);
      return;
    }
    // ファイルを選ばずに開いたときは、保存するときに選ぶ
    let h = handle;
    if (!h) {
      try {
        h = await pickFile();
      } catch {
        return;
      }
      if (!(await ensurePermission(h))) {
        setMessage("ファイルを読み書きする許可がありません");
        return;
      }
      setHandle(h);
    }
    await writeText(h, serializeSpriteFile(file));
    setDirty(new Set());
    setMessage(`保存しました（${new Date().toLocaleTimeString()}）。手元のゲームを開いていれば、すぐ反映されます`);
  }, [file, handle]);

  const entry = file?.sprites[key];

  /** 今の絵を書き換える（元に戻せるよう、前の形を覚える） */
  const updateEntry = useCallback(
    (next: SpriteEntry, remember = true) => {
      if (!file || !entry) return;
      if (remember) {
        const h = (history.current[key] ??= { undo: [], redo: [] });
        h.undo.push(entry);
        if (h.undo.length > 200) h.undo.shift();
        h.redo = [];
      }
      setFile({ ...file, sprites: { ...file.sprites, [key]: next } });
      setDirty((d) => new Set(d).add(key));
    },
    [file, entry, key],
  );

  const undo = useCallback(() => {
    const h = history.current[key];
    const prev = h?.undo.pop();
    if (!file || !entry || !h || !prev) return;
    h.redo.push(entry);
    setFile({ ...file, sprites: { ...file.sprites, [key]: prev } });
    setDirty((d) => new Set(d).add(key));
  }, [file, entry, key]);

  const redo = useCallback(() => {
    const h = history.current[key];
    const next = h?.redo.pop();
    if (!file || !entry || !h || !next) return;
    h.undo.push(entry);
    setFile({ ...file, sprites: { ...file.sprites, [key]: next } });
    setDirty((d) => new Set(d).add(key));
  }, [file, entry, key]);

  // キー操作
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "s") {
        e.preventDefault();
        void save();
      } else if ((e.ctrlKey || e.metaKey) && k === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && k === "y") {
        e.preventDefault();
        redo();
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = TOOLS.find((x) => x.key.toLowerCase() === k);
        if (t) setTool(t.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, undo, redo]);

  useEffect(() => {
    const end = () => {
      drawing.current = null;
    };
    window.addEventListener("pointerup", end);
    return () => window.removeEventListener("pointerup", end);
  }, []);

  if (!file || !entry) {
    return (
      <div className="start">
        <h1>ドット絵エディタ</h1>
        <p>
          ゲームの絵（<code>data/sprites.json</code>）を開いて直し、そのまま上書き保存します。手元でゲームを開いていれば（<code>npm run dev</code>）、保存するとすぐ絵が変わります。
        </p>
        {!supported() ? (
          <p className="warn">このブラウザではファイルに直接書けません。Chrome か Edge で開いてください。</p>
        ) : (
          <div className="start-buttons">
            {remembered && (
              <button type="button" className="primary" onClick={() => void open(remembered)}>
                前回のファイルを開く（{remembered.name}）
              </button>
            )}
            <button type="button" onClick={() => void pickFile().then(open, () => undefined)}>
              data/sprites.json を選ぶ
            </button>
            <button
              type="button"
              onClick={() => {
                setFile(bundled as SpriteFile);
                setMessage("起動したときの data/sprites.json を開きました。保存するときにファイルを選びます");
              }}
            >
              ファイルを選ばずに開く
            </button>
          </div>
        )}
        {message && <p className="message">{message}</p>}
      </div>
    );
  }

  const frame1 = toGrid(entry.frames[0]!);
  const ownFrame2 = entry.frames[1] ? toGrid(entry.frames[1]) : null;
  const autoFrame2 = toGrid(makeSecondFrame(entry.frames[0]!, entry.anim));
  const editingAuto = frame === 1 && !ownFrame2;
  const grid: Grid = frame === 0 ? frame1 : (ownFrame2 ?? autoFrame2);
  const shown = playing && tick % 2 === 1 ? (ownFrame2 ?? autoFrame2) : frame1;

  const setGrid = (g: Grid, remember = true) => {
    if (g === grid) return;
    const frames = [...entry.frames];
    frames[frame] = g;
    updateEntry({ ...entry, frames }, remember);
  };

  const apply = (x: number, y: number, erase: boolean, first: boolean) => {
    if (editingAuto) return;
    if (tool === "picker") {
      const ch = getPixel(grid, x, y);
      if (ch !== TRANSPARENT) setColor(ch);
      setTool("pen");
      return;
    }
    if (tool === "fill") {
      if (first) setGrid(floodFill(grid, x, y, erase ? TRANSPARENT : color));
      return;
    }
    const ch = erase || tool === "eraser" ? TRANSPARENT : color;
    const next = setPixel(grid, x, y, ch);
    if (next === grid) return;
    // ひと筆（押してから離すまで）を、元に戻す1回にまとめる
    const d = drawing.current;
    setGrid(next, !d?.recorded);
    if (d) d.recorded = true;
  };

  const onCellDown = (e: React.PointerEvent, x: number, y: number) => {
    e.preventDefault();
    if (e.altKey) {
      const ch = getPixel(grid, x, y);
      if (ch !== TRANSPARENT) setColor(ch);
      return;
    }
    const erase = e.button === 2;
    drawing.current = { erase, recorded: false };
    apply(x, y, erase, true);
  };

  const onCellEnter = (x: number, y: number) => {
    const d = drawing.current;
    if (!d || tool === "fill" || tool === "picker") return;
    apply(x, y, d.erase, false);
  };

  const usage = paletteUsage(file);
  const selected = file.palette[color];

  const updatePalette = (ch: string, patch: Partial<{ color: string; name: string }>) => {
    const cur = file.palette[ch] ?? { color: "#ffffff", name: "" };
    setFile({ ...file, palette: { ...file.palette, [ch]: { ...cur, ...patch } } });
    setDirty((d) => new Set(d).add("(パレット)"));
  };

  const addColor = () => {
    const ch = freePaletteChars(file)[0];
    if (!ch) {
      setMessage("これ以上色を足せません");
      return;
    }
    updatePalette(ch, { color: "#ffffff", name: "新しい色" });
    setColor(ch);
  };

  const exportPng = () => {
    const c = document.createElement("canvas");
    c.width = c.height = N * pngScale;
    const ctx = c.getContext("2d")!;
    grid.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === TRANSPARENT) return;
        ctx.fillStyle = file.palette[ch]?.color ?? "#f0f";
        ctx.fillRect(x * pngScale, y * pngScale, pngScale, pngScale);
      }),
    );
    c.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${key}${frame === 1 ? "-2" : ""}.png`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
  };

  // 一覧
  const keys = Object.keys(file.sprites);
  const placed = new Set<string>();
  const groups = GROUPS.map((g) => {
    const list = keys.filter((k) => !placed.has(k) && g.test(k, heroIds));
    list.forEach((k) => placed.add(k));
    return { title: g.title, list };
  }).filter((g) => g.list.length > 0);

  return (
    <div className="app" onContextMenu={(e) => e.preventDefault()}>
      <header>
        <h1>ドット絵エディタ</h1>
        <span className="file">{handle?.name ?? "（保存先は未選択）"}</span>
        <button type="button" className="primary" disabled={dirty.size === 0} onClick={() => void save()} title="Ctrl+S">
          保存{dirty.size > 0 ? `（${dirty.size}件）` : ""}
        </button>
        <span className="message">{message}</span>
      </header>

      <nav className="list">
        {groups.map((g) => (
          <section key={g.title}>
            <h2>{g.title}</h2>
            <div className="thumbs">
              {g.list.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`thumb${k === key ? " current" : ""}`}
                  onClick={() => {
                    setKey(k);
                    setFrame(0);
                  }}
                  title={k}
                >
                  <SpriteSvg rows={file.sprites[k]!.frames[0]!} palette={file.palette} size={40} />
                  <span>
                    {dirty.has(k) ? "● " : ""}
                    {names[k] ?? k.replace(/^stamp_/, "")}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </nav>

      <main>
        <div className="title-row">
          <h2>
            {names[key] ?? key} <small>{key}</small>
          </h2>
          <div className="tabs">
            <button type="button" className={frame === 0 ? "on" : ""} onClick={() => setFrame(0)}>
              1コマ目
            </button>
            <button type="button" className={frame === 1 ? "on" : ""} onClick={() => setFrame(1)}>
              2コマ目{ownFrame2 ? "" : "（自動）"}
            </button>
          </div>
        </div>

        {editingAuto && (
          <div className="auto-note">
            <span>2コマ目は自動で作っています（{ANIMS.find((a) => a.id === (entry.anim ?? "breathe"))!.label}）。描くには：</span>
            <button type="button" onClick={() => updateEntry({ ...entry, frames: [entry.frames[0]!, autoFrame2] })}>
              自動の2コマ目をもとに描く
            </button>
            <button type="button" onClick={() => updateEntry({ ...entry, frames: [entry.frames[0]!, frame1] })}>
              1コマ目を写して描く
            </button>
          </div>
        )}
        {frame === 1 && ownFrame2 && (
          <div className="auto-note">
            <label>
              <input type="checkbox" checked={onion} onChange={(e) => setOnion(e.target.checked)} /> 1コマ目を薄く重ねる
            </label>
            <button type="button" onClick={() => updateEntry({ ...entry, frames: [entry.frames[0]!] })}>
              描いた2コマ目を消す（自動に戻す）
            </button>
          </div>
        )}

        <div className={`canvas${editingAuto ? " readonly" : ""}`} style={{ gridTemplateColumns: `repeat(${N}, 1fr)` }}>
          {grid.map((row, y) =>
            [...row].map((ch, x) => {
              const under = frame === 1 && onion && ownFrame2 && ch === TRANSPARENT ? getPixel(frame1, x, y) : TRANSPARENT;
              const bg = ch !== TRANSPARENT ? file.palette[ch]?.color : under !== TRANSPARENT ? file.palette[under]?.color : undefined;
              return (
                <div
                  key={`${x}-${y}`}
                  className={`cell${ch === TRANSPARENT ? " empty" : ""}${under !== TRANSPARENT ? " onion" : ""}`}
                  style={bg ? { background: bg } : undefined}
                  onPointerDown={(e) => onCellDown(e, x, y)}
                  onPointerEnter={() => onCellEnter(x, y)}
                />
              );
            }),
          )}
        </div>
        <p className="hint">左クリック：塗る　右クリック：消す　Alt+クリック：色を拾う　Ctrl+Z：元に戻す　Ctrl+Y：やり直し　Ctrl+S：保存</p>
      </main>

      <aside>
        <section>
          <h2>道具</h2>
          <div className="tools">
            {TOOLS.map((t) => (
              <button key={t.id} type="button" className={tool === t.id ? "on" : ""} onClick={() => setTool(t.id)} title={`キー ${t.key}`}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="tools">
            <button type="button" disabled={editingAuto} onClick={() => setGrid(shift(grid, 0, -1))} title="上へ">↑</button>
            <button type="button" disabled={editingAuto} onClick={() => setGrid(shift(grid, 0, 1))} title="下へ">↓</button>
            <button type="button" disabled={editingAuto} onClick={() => setGrid(shift(grid, -1, 0))} title="左へ">←</button>
            <button type="button" disabled={editingAuto} onClick={() => setGrid(shift(grid, 1, 0))} title="右へ">→</button>
            <button type="button" disabled={editingAuto} onClick={() => setGrid(flipH(grid))}>左右反転</button>
          </div>
          <div className="tools">
            <button type="button" onClick={undo} disabled={!history.current[key]?.undo.length}>元に戻す</button>
            <button type="button" onClick={redo} disabled={!history.current[key]?.redo.length}>やり直し</button>
          </div>
        </section>

        <section>
          <h2>色</h2>
          <div className="palette">
            {Object.entries(file.palette).map(([ch, p]) => (
              <button
                key={ch}
                type="button"
                className={`swatch${ch === color ? " on" : ""}`}
                style={{ background: p.color }}
                title={`${ch}：${p.name}（${usage[ch] ?? 0}枚で使用）`}
                onClick={() => {
                  setColor(ch);
                  if (tool === "eraser" || tool === "picker") setTool("pen");
                }}
              />
            ))}
            <button type="button" className="swatch add" onClick={addColor} title="色を足す">＋</button>
          </div>
          {selected && (
            <div className="color-edit">
              <input type="color" value={selected.color} onChange={(e) => updatePalette(color, { color: e.target.value })} />
              <input type="text" value={selected.name} onChange={(e) => updatePalette(color, { name: e.target.value })} />
              <code>{color}</code>
              <small>この色を変えると、使っている {usage[color] ?? 0} 枚の絵がすべて変わります</small>
            </div>
          )}
        </section>

        <section>
          <h2>動き</h2>
          <select value={entry.anim ?? "breathe"} onChange={(e) => {
            const anim = e.target.value as AnimKind;
            const next: SpriteEntry = { ...entry };
            if (anim === "breathe") delete next.anim;
            else next.anim = anim;
            updateEntry(next);
          }}>
            {ANIMS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <small>2コマ目を描いていないときの、自動の動き方。ゲームで動くのは敵と場に出した英雄だけです</small>
        </section>

        <section>
          <h2>確認</h2>
          <label>
            <input type="checkbox" checked={playing} onChange={(e) => setPlaying(e.target.checked)} /> 動かす
          </label>
          <div className="preview">
            <div className="card-bg">
              <SpriteSvg rows={shown} palette={file.palette} size={48} />
            </div>
            <div className="card-bg">
              <SpriteSvg rows={shown} palette={file.palette} size={96} />
            </div>
          </div>
          <div className="tools">
            <select value={pngScale} onChange={(e) => setPngScale(Number(e.target.value))}>
              {[4, 8, 16, 32].map((s) => (
                <option key={s} value={s}>
                  {N * s}px
                </option>
              ))}
            </select>
            <button type="button" onClick={exportPng}>PNG で書き出す</button>
          </div>
        </section>
      </aside>
    </div>
  );
}
