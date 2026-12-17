import { cardValue } from "../../shared/cards";
import type { Card } from "./types";
import { RuleError } from "./types";

/** Joueur côté serveur. `slots` peut contenir des trous (carte défaussée par débarrassage). */
export class Player {
  connected = true;
  closed = false;
  slots: (Card | null)[] = [];
  memorizeUntil: number | null = null;
  memorizeDone = false;

  constructor(
    readonly id: string,
    public name: string,
  ) {}

  resetForRound(): void {
    this.closed = false;
    this.slots = [];
    this.memorizeUntil = null;
    this.memorizeDone = false;
  }

  /** Ajoute une carte face cachée dans le premier emplacement libre (ou en fin de grille). */
  addCard(card: Card): number {
    const hole = this.slots.indexOf(null);
    if (hole >= 0) {
      this.slots[hole] = card;
      return hole;
    }
    this.slots.push(card);
    return this.slots.length - 1;
  }

  cardAt(slot: number): Card {
    const card = Number.isInteger(slot) ? this.slots[slot] : undefined;
    if (!card) throw new RuleError("Cette carte n'existe pas.");
    return card;
  }

  replaceAt(slot: number, card: Card): Card {
    const old = this.cardAt(slot);
    this.slots[slot] = card;
    return old;
  }

  removeAt(slot: number): Card {
    const card = this.cardAt(slot);
    this.slots[slot] = null;
    while (this.slots.length > 0 && this.slots[this.slots.length - 1] === null) this.slots.pop();
    return card;
  }

  filledSlots(): number[] {
    const out: number[] = [];
    this.slots.forEach((c, i) => {
      if (c) out.push(i);
    });
    return out;
  }

  score(): number {
    return this.slots.reduce((sum, c) => sum + (c ? cardValue(c) : 0), 0);
  }
}
