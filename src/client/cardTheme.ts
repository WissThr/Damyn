/**
 * Cartes personnalisées : une image par valeur (+ dos et face par défaut), purement locale.
 *
 * - Les images restent sur l'appareil du joueur (IndexedDB) : rien n'est envoyé au serveur ni aux autres joueurs.
 * - Elles ne s'appliquent qu'aux cartes déjà visibles (classe `k-…` posée par `cardFace`), le dos est identique
 *   pour toutes les cartes : aucune information cachée n'est ajoutée au DOM.
 * - Les valeurs restent écrites par-dessus l'image (coins sur pastille lisible).
 */
import { isRed, type CardFace } from "../shared/cards";

export type ThemeKey = "back" | "face" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "11" | "12" | "13b" | "13r";

export interface ThemeSlot {
  readonly key: ThemeKey;
  readonly label: string;
  /** Carte d'exemple pour l'aperçu (absente pour le dos). */
  readonly sample?: CardFace;
  /** Nom de fichier conseillé pour l'import groupé. */
  readonly file: string;
}

export const THEME_SLOTS: readonly ThemeSlot[] = [
  { key: "back", label: "Dos", file: "dos.png" },
  { key: "face", label: "Toutes les faces", sample: { rank: 5, suit: "C" }, file: "face.png" },
  { key: "1", label: "As", sample: { rank: 1, suit: "S" }, file: "as.png" },
  ...([2, 3, 4, 5, 6, 7, 8, 9, 10] as const).map((r, i) => ({
    key: String(r) as ThemeKey,
    label: String(r),
    sample: { rank: r, suit: (["H", "C", "D", "S"] as const)[i % 4]! },
    file: `${r}.png`,
  })),
  { key: "11", label: "Valet", sample: { rank: 11, suit: "D" }, file: "valet.png" },
  { key: "12", label: "Dame", sample: { rank: 12, suit: "H" }, file: "dame.png" },
  { key: "13b", label: "Roi noir", sample: { rank: 13, suit: "S" }, file: "roi-noir.png" },
  { key: "13r", label: "Roi rouge", sample: { rank: 13, suit: "H" }, file: "roi-rouge.png" },
];

export function themeKeyOf(card: CardFace): ThemeKey {
  if (card.rank === 13) return isRed(card.suit) ? "13r" : "13b";
  return String(card.rank) as ThemeKey;
}

/** Associe un nom de fichier à une ou plusieurs valeurs (« roi.png » couvre les deux rois). */
export function keysForFileName(fileName: string): ThemeKey[] {
  const n = fileName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9]/g, "");
  const map: Record<string, ThemeKey[]> = {
    dos: ["back"], back: ["back"], verso: ["back"],
    face: ["face"], faces: ["face"], fond: ["face"], defaut: ["face"], default: ["face"], toutes: ["face"],
    as: ["1"], a: ["1"], ace: ["1"], "1": ["1"], "01": ["1"],
    valet: ["11"], v: ["11"], j: ["11"], jack: ["11"], "11": ["11"],
    dame: ["12"], d: ["12"], q: ["12"], queen: ["12"], reine: ["12"], "12": ["12"],
    roi: ["13b", "13r"], k: ["13b", "13r"], king: ["13b", "13r"],
    roinoir: ["13b"], rn: ["13b"], kb: ["13b"], kingblack: ["13b"], blackking: ["13b"], "13": ["13b"],
    roirouge: ["13r"], rr: ["13r"], kr: ["13r"], kingred: ["13r"], redking: ["13r"], "0": ["13r"],
  };
  for (let r = 2; r <= 10; r++) {
    map[String(r)] = [String(r) as ThemeKey];
    map[`0${r}`] = [String(r) as ThemeKey];
  }
  return map[n] ?? [];
}

const DB_NAME = "damyn-cards";
const STORE = "images";
const MAX_FILE_BYTES = 15 * 1024 * 1024;
/** Taille de stockage : ratio carte 5:7, suffisant pour un affichage net en haute densité. */
const OUT_W = 400;
const OUT_H = 560;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = run(t.objectStore(STORE));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image illisible"));
    };
    img.src = url;
  });
}

/** Recadre (cover) au format carte et réduit : images légères, transparence conservée. */
async function normalize(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error(`« ${file.name} » n'est pas une image.`);
  if (file.size > MAX_FILE_BYTES) throw new Error(`« ${file.name} » est trop lourde (15 Mo max).`);
  const img = await loadImage(file);
  const canvas = document.createElement("canvas");
  canvas.width = OUT_W;
  canvas.height = OUT_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponible");
  const scale = Math.max(OUT_W / img.naturalWidth, OUT_H / img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  ctx.drawImage(img, (OUT_W - w) / 2, (OUT_H - h) / 2, w, h);
  return new Promise((resolve, reject) =>
    // WebP (avec transparence) si le navigateur sait l'encoder, sinon il renvoie du PNG.
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Conversion impossible"))), "image/webp", 0.9),
  );
}

export class CardTheme {
  private readonly urls = new Map<ThemeKey, string>();
  private readonly style = document.createElement("style");
  private db: Promise<IDBDatabase> | null = null;
  private listeners: (() => void)[] = [];

  constructor() {
    this.style.id = "card-theme";
    document.head.appendChild(this.style);
  }

  onChange(cb: () => void): void {
    this.listeners.push(cb);
  }

  has(key: ThemeKey): boolean {
    return this.urls.has(key);
  }

  get count(): number {
    return this.urls.size;
  }

  private getDb(): Promise<IDBDatabase> {
    this.db ??= openDb();
    return this.db;
  }

  async load(): Promise<void> {
    try {
      const db = await this.getDb();
      const keys = ((await tx(db, "readonly", (s) => s.getAllKeys())) ?? []) as ThemeKey[];
      for (const key of keys) {
        const blob = (await tx(db, "readonly", (s) => s.get(key))) as Blob | undefined;
        if (blob instanceof Blob) this.urls.set(key, URL.createObjectURL(blob));
      }
    } catch (err) {
      // Navigation privée ou IndexedDB indisponible : les cartes classiques restent utilisées.
      console.warn("[damyn] thème de cartes indisponible", err);
    }
    this.apply();
  }

  async set(key: ThemeKey, file: File): Promise<void> {
    const blob = await normalize(file);
    const db = await this.getDb();
    await tx(db, "readwrite", (s) => s.put(blob, key));
    this.replaceUrl(key, URL.createObjectURL(blob));
    this.apply();
  }

  /** Import groupé : chaque fichier est rangé d'après son nom. Retourne les fichiers non reconnus. */
  async importMany(files: readonly File[]): Promise<{ done: number; unknown: string[]; failed: string[] }> {
    let done = 0;
    const unknown: string[] = [];
    const failed: string[] = [];
    for (const file of files) {
      const keys = keysForFileName(file.name);
      if (keys.length === 0) {
        unknown.push(file.name);
        continue;
      }
      try {
        for (const key of keys) await this.set(key, file);
        done++;
      } catch {
        failed.push(file.name);
      }
    }
    return { done, unknown, failed };
  }

  async remove(key: ThemeKey): Promise<void> {
    const db = await this.getDb();
    await tx(db, "readwrite", (s) => s.delete(key));
    this.replaceUrl(key, null);
    this.apply();
  }

  async clear(): Promise<void> {
    const db = await this.getDb();
    await tx(db, "readwrite", (s) => s.clear());
    for (const key of [...this.urls.keys()]) this.replaceUrl(key, null);
    this.apply();
  }

  private replaceUrl(key: ThemeKey, url: string | null): void {
    const old = this.urls.get(key);
    if (old) URL.revokeObjectURL(old);
    if (url) this.urls.set(key, url);
    else this.urls.delete(key);
  }

  /** Feuille de style générée : seules des URL blob: locales y figurent. */
  private apply(): void {
    const rules: string[] = [];
    const img = (url: string) => `background-image: url("${url}"); background-size: cover; background-position: center;`;
    const back = this.urls.get("back");
    if (back) rules.push(`.card.back { ${img(back)} }`);
    const faceRule = (sel: string, url: string) =>
      rules.push(`${sel} { ${img(url)} } ${sel} .pip { display: none; } ${sel} .corner { background: #fffffff0; border-radius: 4px; padding: 2px 3px; box-shadow: 0 1px 3px #0005; }`);
    const face = this.urls.get("face");
    if (face) faceRule(".card.face", face);
    for (const slot of THEME_SLOTS) {
      if (slot.key === "back" || slot.key === "face") continue;
      const url = this.urls.get(slot.key);
      if (url) faceRule(`.card.face.k-${slot.key}`, url);
    }
    this.style.textContent = rules.join("\n");
    for (const cb of this.listeners) cb();
  }
}
