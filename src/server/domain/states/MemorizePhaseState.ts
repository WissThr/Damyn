import { MEMORIZE_COUNT } from "../../../shared/protocol";
import type { Game } from "../Game";
import { RuleError, slotLoc } from "../types";
import { GameState } from "./GameState";
import { PlayerTurnState } from "./PlayerTurnState";

/** Chaque joueur retourne 2 cartes, visibles pour lui seul pendant `visibleTps`. */
export class MemorizePhaseState extends GameState {
  readonly phase = "memorize" as const;
  private chooseDeadline = 0;

  override onEnter(g: Game): void {
    this.chooseDeadline = g.now() + g.actionMs;
  }

  override memorize(g: Game, actor: string, slots: readonly [number, number]): void {
    const p = g.player(actor);
    if (p.memorizeUntil !== null) throw new RuleError("Vous avez déjà choisi vos cartes.");
    const [a, b] = slots;
    if (a === b) throw new RuleError(`Choisissez ${MEMORIZE_COUNT} cartes différentes.`);
    const cards = [p.cardAt(a), p.cardAt(b)];
    for (const c of cards) g.reveal(actor, c.id, g.visibleMs);
    p.memorizeUntil = g.now() + g.visibleMs;
    g.log(`${p.name} mémorise ses cartes.`);
    // Public : tout le monde voit QUELLES cartes sont regardées (jamais leur valeur).
    g.fx({ sound: "flip", flashes: [a, b].map((s) => ({ loc: slotLoc(actor, s), tone: "info" as const, icon: "👁" })) });
  }

  override tick(g: Game, now: number): boolean {
    let changed = false;
    if (now >= this.chooseDeadline) {
      for (const p of g.players) {
        if (p.memorizeUntil === null) {
          const pick = g.timeoutStrategy.chooseMemorize(g, p.id);
          this.memorize(g, p.id, pick);
          changed = true;
        }
      }
    }
    for (const p of g.players) {
      if (!p.memorizeDone && p.memorizeUntil !== null && now >= p.memorizeUntil) {
        p.memorizeDone = true;
        changed = true;
      }
    }
    if (g.players.every((p) => p.memorizeDone)) {
      const first = g.players[g.rng.int(g.players.length)];
      if (first) {
        g.transitionTo(new PlayerTurnState(first.id));
        changed = true;
      }
    }
    return changed;
  }

  override deadline(g: Game): number | null {
    const ds: number[] = [];
    if (g.players.some((p) => p.memorizeUntil === null)) ds.push(this.chooseDeadline);
    for (const p of g.players) if (!p.memorizeDone && p.memorizeUntil !== null) ds.push(p.memorizeUntil);
    return ds.length ? Math.min(...ds) : null;
  }

  /** Échéance affichée côté client. */
  get publicDeadline(): number {
    return this.chooseDeadline;
  }
}
