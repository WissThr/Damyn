import type { CardFace, EffectKind } from "../../shared/cards";
import type { Fx, FxLoc, PileSource, TurnStep } from "../../shared/protocol";

/** Carte côté serveur : l'id opaque ne quitte jamais le serveur. */
export interface Card extends CardFace {
  readonly id: string;
}

/** Générateur aléatoire injectable (crypto en prod, déterministe en test). */
export interface Rng {
  /** Entier uniforme dans [0, maxExclusive). */
  int(maxExclusive: number): number;
}

/** Erreur de règle : l'action est refusée, l'état n'est pas modifié. */
export class RuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuleError";
  }
}

/** Une carte rendue temporairement visible à un seul joueur (mémorisation, Dame). */
export interface Reveal {
  readonly viewerId: string;
  readonly cardId: string;
  readonly until: number;
}

/** Que faire une fois l'effet résolu : finir le tour, ou reprendre le tour en cours (débarrassage hors tour). */
export type AfterEffect = "endTurn" | "resume";

export interface PendingEffect {
  readonly ownerId: string;
  readonly kind: EffectKind;
  readonly then: AfterEffect;
  readonly deadline: number;
}

export interface HeldCard {
  readonly card: Card;
  readonly source: PileSource;
}

export interface TurnContext {
  readonly playerId: string;
  step: TurnStep;
  held: HeldCard | null;
  deadline: number;
}

export function shuffleInPlace<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const a = items[i] as T;
    items[i] = items[j] as T;
    items[j] = a;
  }
  return items;
}

export function pickRandom<T>(items: readonly T[], rng: Rng): T | undefined {
  if (items.length === 0) return undefined;
  return items[rng.int(items.length)];
}

/** Mouvement côté serveur : la carte réelle + qui a le droit de voir sa face pendant l'animation. */
export interface FxMoveRec {
  readonly from: FxLoc;
  readonly to: FxLoc;
  readonly card?: Card;
  /** "all" = public, un id de joueur = lui seul, absent = personne. */
  readonly visibleTo?: "all" | string;
}

export interface FxRec extends Omit<Fx, "moves"> {
  readonly moves?: readonly FxMoveRec[];
}

export const PUBLIC_VIEWER = "*";

export const pileLoc: FxLoc = { z: "pile" };
export const discardLoc: FxLoc = { z: "discard" };
export const heldLoc: FxLoc = { z: "held" };
export const slotLoc = (playerId: string, slot: number): FxLoc => ({ z: "slot", playerId, slot });
