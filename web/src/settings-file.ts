import { type EnemyPreferences, parseEnemyPreferences, saveEnemyPreferences } from "./enemy-preferences";

export interface SettingsFolder {
  name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    getFile(): Promise<{ text(): Promise<string> }>;
    createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
  }>;
  queryPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
}

export function parseSettingsDocument(text: string): Record<string, unknown> {
  const doc: unknown = JSON.parse(text);
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("Settings must be a JSON object.");
  return doc as Record<string, unknown>;
}

export function settingsDocument(text: string, value: EnemyPreferences): string {
  const doc = parseSettingsDocument(text);
  return JSON.stringify({ ...doc, enemies: parseEnemyPreferences(value) }, null, 2) + "\n";
}

export async function readFolderSettings(folder: SettingsFolder): Promise<EnemyPreferences | null> {
  try {
    const file = await (await folder.getFileHandle("settings.json")).getFile();
    const doc = parseSettingsDocument(await file.text());
    return doc.enemies === undefined ? null : parseEnemyPreferences(doc.enemies);
  } catch (e) {
    if ((e as DOMException).name === "NotFoundError") return null;
    throw e;
  }
}

export async function writeFolderSettings(folder: SettingsFolder, value: EnemyPreferences): Promise<void> {
  // Touch only settings.json; never read or rewrite the connector's config.json or credentials.
  let existing = "{}";
  try { existing = await (await (await folder.getFileHandle("settings.json")).getFile()).text(); }
  catch (e) { if ((e as DOMException).name !== "NotFoundError") throw e; }
  const text = settingsDocument(existing, value);
  const writer = await (await folder.getFileHandle("settings.json", { create: true })).createWritable();
  try { await writer.write(text); await writer.close(); }
  catch (e) { await writer.abort().catch(() => {}); throw e; }
}

/** Directory permissions are browser-owned. IndexedDB remembers the handle, never a credential. */
export async function rememberedSettingsFolder(save?: SettingsFolder): Promise<SettingsFolder | null> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("fantasy-agents-settings", 1);
    open.onblocked = () => resolve(null);
    open.onupgradeneeded = () => open.result.createObjectStore("folders");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      let tx: IDBTransaction;
      let request: IDBRequest;
      try {
        tx = db.transaction("folders", save ? "readwrite" : "readonly");
        request = save ? tx.objectStore("folders").put(save, "settings") : tx.objectStore("folders").get("settings");
      } catch (error) { db.close(); reject(error); return; }
      let result: SettingsFolder | null = null;
      request.onsuccess = () => { result = save ?? request.result ?? null; };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

export async function restoreLocalEnemySettings(): Promise<void> {
  try {
    const folder = await rememberedSettingsFolder();
    if (folder && await folder.queryPermission({ mode: "readwrite" }) === "granted") {
      const value = await readFolderSettings(folder);
      if (value) saveEnemyPreferences(value);
    }
  } catch { /* Keep browser choices if the folder is offline or permission expired. */ }
}
