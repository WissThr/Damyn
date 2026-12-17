/**
 * GoF Strategy : que faire quand `actionTps` expire. La stratégie produit des Commands
 * valides (jamais « fermer ») pour éviter l'inactivité.
 */
import { DiscardHeldCommand, DrawCommand, SwapCommand, type Command } from "../commands/Command";
import type { Game } from "../Game";
import { pickRandom } from "../types";

export interface TimeoutStrategy {
  nextTurnCommand(g: Game, playerId: string): Command | null;
  chooseMemorize(g: Game, playerId: string): [number, number];
}

export class RandomTimeoutStrategy implements TimeoutStrategy {
  nextTurnCommand(g: Game, playerId: string): Command | null {
    const t = g.turn;
    if (!t || t.playerId !== playerId) return null;
    const p = g.player(playerId);
    if (t.step === "choose") {
      const canPile = g.pile.length > 0 || g.discard.length > 1;
      const canDiscard = g.discard.length > 0 && p.filledSlots().length > 0;
      const options: Command[] = [];
      if (canPile) options.push(new DrawCommand("pile"));
      if (canDiscard) options.push(new DrawCommand("discard"));
      return pickRandom(options, g.rng) ?? null;
    }
    if (t.step === "holding" && t.held) {
      const options: Command[] = p.filledSlots().map((s) => new SwapCommand(s));
      if (t.held.source === "pile") options.push(new DiscardHeldCommand());
      return pickRandom(options, g.rng) ?? null;
    }
    return null;
  }

  chooseMemorize(g: Game, playerId: string): [number, number] {
    const slots = [...g.player(playerId).filledSlots()];
    const a = slots.splice(g.rng.int(slots.length), 1)[0] ?? 0;
    const b = slots[g.rng.int(Math.max(1, slots.length))] ?? 1;
    return [a, b];
  }
}
