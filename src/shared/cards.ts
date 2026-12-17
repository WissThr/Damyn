/** Modèle de carte partagé client/serveur (aucune donnée secrète ici : uniquement des types et règles de valeur). */
export type Suit = "S" | "H" | "D" | "C"; // Pique, Cœur, Carreau, Trèfle
export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13;

/** Face visible d'une carte : la seule forme sous laquelle une carte quitte le serveur. */
export interface CardFace {
  readonly rank: Rank;
  readonly suit: Suit;
}

export const SUITS: readonly Suit[] = ["S", "H", "D", "C"];
export const RANKS: readonly Rank[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

export function isRed(suit: Suit): boolean {
  return suit === "H" || suit === "D";
}

/** As = 1, 2..10 = valeur faciale, Valet = 11, Dame = 12, Roi noir = 13, Roi rouge = 0. */
export function cardValue(card: CardFace): number {
  if (card.rank === 13) return isRed(card.suit) ? 0 : 13;
  return card.rank;
}

export type EffectKind = "ace" | "two" | "eight" | "queen";

export function effectKindOf(card: CardFace): EffectKind | null {
  switch (card.rank) {
    case 1:
      return "ace";
    case 2:
      return "two";
    case 8:
      return "eight";
    case 12:
      return "queen";
    default:
      return null;
  }
}

export const EFFECT_LABELS: Record<EffectKind, string> = {
  ace: "As — un joueur pioche 1 carte",
  two: "2 — un joueur pioche 2 cartes",
  eight: "8 — échanger 2 cartes entre 2 joueurs",
  queen: "Dame — regarder 1 carte",
};

export function rankLabel(rank: Rank): string {
  switch (rank) {
    case 1:
      return "A";
    case 11:
      return "V";
    case 12:
      return "D";
    case 13:
      return "R";
    default:
      return String(rank);
  }
}

export function suitSymbol(suit: Suit): string {
  return { S: "♠", H: "♥", D: "♦", C: "♣" }[suit];
}

export function cardLabel(card: CardFace): string {
  return `${rankLabel(card.rank)}${suitSymbol(card.suit)}`;
}
