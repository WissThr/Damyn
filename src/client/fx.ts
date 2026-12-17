/**
 * Lecteur d'effets visuels. Le serveur décrit « la carte va de A à B » (FxLoc) ;
 * on anime une carte volante de la position A (DOM avant mise à jour) vers B (DOM après),
 * pendant que la destination reste masquée. Aucune information n'est déduite côté client :
 * la face n'est affichée que si le serveur l'a jointe au fx.
 */
import type { Fx, FxLoc, FxMove } from "../shared/protocol";
import type { AudioEngine } from "./audio";
import { cardBack, cardFace } from "./ui/html";

export const locKey = (l: FxLoc): string => (l.z === "slot" ? `slot:${l.playerId}:${l.slot}` : l.z);

interface QueuedMove {
  readonly move: FxMove;
  readonly fromRect: DOMRect | null;
}

interface QueuedFx {
  readonly fx: Fx;
  readonly moves: QueuedMove[];
  readonly flashRects: (DOMRect | null)[];
}

const FLIGHT_MS = 540;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class FxPlayer {
  private queue: QueuedFx[] = [];
  private running = false;
  private readonly hidden = new Map<string, number>();
  private generation = 0;

  constructor(
    private readonly layer: HTMLElement,
    private readonly audio: AudioEngine,
    private readonly you: () => string | null,
  ) {}

  /** Une destination masquée en attendant que sa carte « atterrisse ». */
  isHidden(key: string): boolean {
    return (this.hidden.get(key) ?? 0) > 0;
  }

  /** À appeler à la réception du fx, AVANT d'afficher le nouvel état (on mémorise les positions de départ). */
  enqueue(fx: Fx): void {
    const moves = (fx.moves ?? []).map((move) => {
      const key = locKey(move.to);
      this.hidden.set(key, (this.hidden.get(key) ?? 0) + 1);
      return { move, fromRect: rectOf(move.from) };
    });
    const flashRects = (fx.flashes ?? []).map((f) => rectOf(f.loc));
    this.queue.push({ fx, moves, flashRects });
    setTimeout(() => this.kick(), 80); // filet de sécurité si aucun état ne suit
  }

  /** À appeler juste après le rendu du nouvel état. */
  kick(): void {
    if (!this.running) void this.run();
  }

  clear(): void {
    this.generation++;
    this.queue = [];
    this.hidden.clear();
    this.layer.replaceChildren();
    this.running = false;
  }

  private async run(): Promise<void> {
    this.running = true;
    const gen = this.generation;
    while (this.queue.length > 0 && gen === this.generation) {
      const q = this.queue.shift() as QueuedFx;
      const speed = this.queue.length > 3 ? 0.5 : 1; // rattrapage si le jeu va plus vite que l'animation
      await this.play(q, speed);
    }
    if (gen === this.generation) this.running = false;
  }

  private async play(q: QueuedFx, speed: number): Promise<void> {
    const { fx } = q;
    const mine = fx.turnOf !== undefined && fx.turnOf === this.you();
    if (fx.sound === "turn") this.audio.play(mine ? "yourTurn" : "turn");
    else if (fx.sound && fx.sound !== "place") this.audio.play(fx.sound);
    if (mine) this.banner("À vous de jouer !", "you");
    if (fx.banner) this.banner(fx.banner);
    (fx.flashes ?? []).forEach((f, i) => this.ring(q.flashRects[i] ?? rectOf(f.loc), f.tone, f.icon));

    if (q.moves.length > 0) {
      const stagger = (fx.stagger ?? 0) * speed;
      await Promise.all(
        q.moves.map(async (m, i) => {
          if (stagger) await wait(i * stagger);
          await this.fly(m, FLIGHT_MS * speed);
        }),
      );
      if (fx.sound === "place") this.audio.play("place");
      await wait(70 * speed);
    } else if (fx.flashes?.length) {
      await wait(260 * speed);
    }
  }

  private async fly(q: QueuedMove, duration: number): Promise<void> {
    const key = locKey(q.move.to);
    try {
      const toEl = elOf(q.move.to);
      const from = q.fromRect ?? rectOf(q.move.from);
      if (!toEl || !from) return;
      const to = toEl.getBoundingClientRect();
      if (to.width === 0) return;

      const { card, from: a, to: b } = q.move;
      const startFace = !!card && (a.z === "discard" || a.z === "held");
      const endFace = !!card && (b.z === "discard" || b.z === "held");

      const fly = document.createElement("div");
      fly.className = "fly";
      Object.assign(fly.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px` });
      const inner = document.createElement("div");
      inner.className = "fly-inner";
      inner.innerHTML = card
        ? `<div class="fly-side">${cardFace(card)}</div><div class="fly-side fly-back">${cardBack()}</div>`
        : `<div class="fly-side">${cardBack()}</div>`;
      fly.append(inner);
      this.layer.append(fly);

      const dx = from.left - to.left;
      const dy = from.top - to.top;
      const sx = from.width / to.width;
      const sy = from.height / to.height;
      const lift = Math.min(90, 30 + Math.hypot(dx, dy) * 0.15);
      const mid = 1.15;
      const anim = fly.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
          { transform: `translate(${dx / 2}px, ${dy / 2 - lift}px) scale(${((sx + 1) / 2) * mid}, ${((sy + 1) / 2) * mid})`, offset: 0.5 },
          { transform: "translate(0, 0) scale(1, 1)" },
        ],
        { duration, easing: "cubic-bezier(.35,.75,.3,1)" },
      );
      if (card) {
        const deg = (face: boolean): string => `rotateY(${face ? 0 : 180}deg)`;
        inner.animate([{ transform: deg(startFace) }, { transform: deg(endFace) }], {
          duration,
          easing: "ease-in-out",
          fill: "forwards",
        });
      }
      await anim.finished.catch(() => undefined);
      fly.remove();
      if (b.z === "slot") this.ring(to, "info"); // repère d'atterrissage : on peut « suivre » la carte
    } finally {
      const n = (this.hidden.get(key) ?? 1) - 1;
      if (n <= 0) {
        this.hidden.delete(key);
        document.querySelector(`[data-loc="${key}"]`)?.classList.remove("anim-hidden");
      } else this.hidden.set(key, n);
    }
  }

  private ring(rect: DOMRect | null, tone: string, icon?: string): void {
    if (!rect || rect.width === 0) return;
    const r = document.createElement("div");
    r.className = `ring ${tone}`;
    Object.assign(r.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    if (icon) {
      const i = document.createElement("span");
      i.textContent = icon;
      r.append(i);
    }
    this.layer.append(r);
    const a = r.animate(
      [
        { opacity: 0, transform: "scale(.85)" },
        { opacity: 1, transform: "scale(1.08)", offset: 0.25 },
        { opacity: 1, transform: "scale(1)", offset: 0.7 },
        { opacity: 0, transform: "scale(1.15)" },
      ],
      { duration: icon ? 1300 : 700, easing: "ease-out" },
    );
    void a.finished.then(() => r.remove(), () => r.remove());
  }

  private banner(text: string, variant = ""): void {
    const b = document.createElement("div");
    b.className = `banner ${variant}`;
    b.textContent = text; // jamais d'HTML : peut contenir des pseudos
    this.layer.append(b);
    const a = b.animate(
      [
        { opacity: 0, transform: "translate(-50%, -50%) scale(.7)" },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1.05)", offset: 0.15 },
        { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.8 },
        { opacity: 0, transform: "translate(-50%, -60%) scale(1)" },
      ],
      { duration: 1700, easing: "ease-out" },
    );
    void a.finished.then(() => b.remove(), () => b.remove());
  }
}

function elOf(loc: FxLoc): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(`[data-loc="${locKey(loc)}"]`);
  return el?.querySelector<HTMLElement>(".card") ?? el;
}

function rectOf(loc: FxLoc): DOMRect | null {
  const el = elOf(loc);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 ? r : null;
}
