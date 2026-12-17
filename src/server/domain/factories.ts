/**
 * GoF Factory : création du paquet, des joueurs et mise en place d'une manche.
 */
import { RANKS, SUITS } from "../../shared/cards";
import { HAND_SIZE } from "../../shared/protocol";
import { Player } from "./Player";
import type { Card, Rng } from "./types";
import { shuffleInPlace } from "./types";

export class DeckFactory {
  private static counter = 0;

  /** Paquet standard de 52 cartes, mélangé (Fisher-Yates). Le sommet de la pioche est la fin du tableau. */
  static createShuffledDeck(rng: Rng): Card[] {
    const deck: Card[] = [];
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push({ id: `c${++DeckFactory.counter}_${rng.int(1e9).toString(36)}`, rank, suit });
      }
    }
    return shuffleInPlace(deck, rng);
  }
}

export class PlayerFactory {
  static create(rng: Rng, name: string): Player {
    const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
    let id = "p_";
    for (let i = 0; i < 10; i++) id += alphabet[rng.int(alphabet.length)];
    return new Player(id, name);
  }
}

export interface RoundSetup {
  readonly pile: Card[];
  readonly discard: Card[];
}

export class RoundFactory {
  /** Distribue HAND_SIZE cartes face cachée par joueur et retourne une carte pour lancer la défausse. */
  static deal(players: readonly Player[], rng: Rng): RoundSetup {
    const pile = DeckFactory.createShuffledDeck(rng);
    for (const p of players) p.resetForRound();
    for (let i = 0; i < HAND_SIZE; i++) {
      for (const p of players) {
        const card = pile.pop();
        if (card) p.addCard(card);
      }
    }
    const first = pile.pop();
    return { pile, discard: first ? [first] : [] };
  }
}
