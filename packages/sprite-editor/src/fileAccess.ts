// data/sprites.json を Chrome のファイルの仕組み（File System Access API）で直接読み書きする。
// 選んだファイルは IndexedDB に覚えておき、次からは「前回のファイルを開く」で開ける

declare global {
  interface Window {
    showOpenFilePicker?: (options?: {
      types?: { description: string; accept: Record<string, string[]> }[];
      multiple?: boolean;
    }) => Promise<FileSystemFileHandle[]>;
  }
  interface FileSystemHandle {
    queryPermission?(d: { mode: "read" | "readwrite" }): Promise<PermissionState>;
    requestPermission?(d: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  }
}

const DB = "sprite-editor";
const STORE = "handles";
const KEY = "sprites.json";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

export function supported(): boolean {
  return typeof window.showOpenFilePicker === "function";
}

/** ファイルを選ぶ（覚えておく） */
export async function pickFile(): Promise<FileSystemFileHandle> {
  const [handle] = await window.showOpenFilePicker!({
    types: [{ description: "sprites.json", accept: { "application/json": [".json"] } }],
  });
  if (!handle) throw new Error("ファイルが選ばれていません");
  await idb("readwrite", (s) => s.put(handle, KEY));
  return handle;
}

/** 前回選んだファイル（なければ null） */
export async function rememberedFile(): Promise<FileSystemFileHandle | null> {
  try {
    return (await idb<FileSystemFileHandle | undefined>("readonly", (s) => s.get(KEY))) ?? null;
  } catch {
    return null;
  }
}

/** 読み書きの許可をもらう（ボタンを押したときに呼ぶ） */
export async function ensurePermission(handle: FileSystemFileHandle): Promise<boolean> {
  const opts = { mode: "readwrite" as const };
  if ((await handle.queryPermission?.(opts)) === "granted") return true;
  return (await handle.requestPermission?.(opts)) === "granted";
}

export async function readText(handle: FileSystemFileHandle): Promise<string> {
  return (await handle.getFile()).text();
}

export async function writeText(handle: FileSystemFileHandle, text: string): Promise<void> {
  const w = await handle.createWritable();
  await w.write(text);
  await w.close();
}
