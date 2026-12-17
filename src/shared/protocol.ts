/**
 * Contrat réseau PartyServer <-> client.
 * Règle d'or : le serveur n'envoie JAMAIS une CardFace pour une carte que le destinataire n'a pas le droit de voir.
 */
import type { CardFace, EffectKind } from "./cards";

export const PARTY_NAME = "damyn"; // binding `Damyn` -> /parties/damyn/:room
export const ROOM_CODE_REGEX = /^[A-Z]{4}$/;
export const MAX_PLAYERS = 8;
export const MAX_NAME_LENGTH = 16;
export const HAND_SIZE = 4;
export const MEMORIZE_COUNT = 2;
export const CHAT_MAX_LENGTH = 200;
/** Durée pendant laquelle une carte d'une paire ratée reste face visible. */
export const PAIR_FAIL_REVEAL_MS = 2000;
/** Score maximal autorisé pour celui qui ferme : au-dessus, il perd automatiquement et finit dernier. */
export const CLOSER_MAX_SCORE = 5;

export interface Settings {
  readonly visibleTps: number; // secondes de mémorisation
  readonly actionTps: number; // secondes avant action aléatoire
}

export const DEFAULT_SETTINGS: Settings = { visibleTps: 5, actionTps: 30 };
export const SETTINGS_LIMITS = {
  visibleTps: { min: 2, max: 30 },
  actionTps: { min: 5, max: 180 },
} as const;

export type PileSource = "pile" | "discard";

export interface SlotRef {
  readonly playerId: string;
  readonly slot: number;
}

export type EffectTarget =
  | { readonly kind: "player"; readonly playerId: string } // As, 2
  | { readonly kind: "slot"; readonly ref: SlotRef } // Dame
  | { readonly kind: "swap"; readonly a: SlotRef; readonly b: SlotRef }; // 8

/* ------------------------------------------------------------------ */
/* Client -> Serveur                                                   */
/* ------------------------------------------------------------------ */
export type ClientMessage =
  | { readonly t: "settings"; readonly settings: Settings }
  | { readonly t: "start" }
  | { readonly t: "memorize"; readonly slots: readonly [number, number] }
  | { readonly t: "draw"; readonly source: PileSource }
  | { readonly t: "swap"; readonly slot: number }
  | { readonly t: "discard" }
  | { readonly t: "close" }
  | { readonly t: "pair"; readonly slot: number; readonly discardVersion: number }
  | { readonly t: "effect"; readonly target: EffectTarget }
  | { readonly t: "skipEffect" }
  | { readonly t: "restart" }
  | { readonly t: "chat"; readonly text: string };

/* ------------------------------------------------------------------ */
/* Serveur -> Client (vue filtrée par joueur)                          */
/* ------------------------------------------------------------------ */
export type Phase = "lobby" | "memorize" | "turn" | "final" | "over";
export type TurnStep = "choose" | "holding" | "resolving";

export interface SlotView {
  readonly empty: boolean;
  /** Présent uniquement si le destinataire a le droit de voir la carte. */
  readonly card?: CardFace;
  /** true si la carte n'est visible que temporairement (mémorisation, Dame). */
  readonly peek?: boolean;
}

export interface PlayerView {
  readonly id: string;
  readonly name: string;
  readonly connected: boolean;
  readonly closed: boolean;
  readonly memorizeChosen: boolean;
  readonly memorizeDone: boolean;
  readonly slots: readonly SlotView[];
  readonly score?: number;
}

export interface HeldView {
  readonly source: PileSource;
  readonly card?: CardFace;
}

export interface PendingEffectView {
  readonly ownerId: string;
  readonly kind: EffectKind;
}

export interface GameView {
  readonly roomCode: string;
  readonly you: string;
  readonly hostId: string;
  readonly phase: Phase;
  readonly settings: Settings;
  readonly players: readonly PlayerView[];
  readonly pileCount: number;
  readonly discardCount: number;
  readonly discardTop: CardFace | null;
  readonly discardVersion: number;
  readonly activePlayerId: string | null;
  readonly turnStep: TurnStep | null;
  readonly held: HeldView | null;
  readonly pendingEffect: PendingEffectView | null;
  readonly deadline: number | null; // epoch ms (horloge serveur)
  readonly closerId: string | null;
  readonly winners: readonly string[];
  /** Classement final (ids, du 1er au dernier) ; vide avant la fin de partie. */
  readonly ranking: readonly string[];
  /** true si le joueur qui a fermé avait plus de CLOSER_MAX_SCORE points (perdu d'office). */
  readonly closerPenalized: boolean;
  readonly serverNow: number;
}

export type EventTone = "info" | "good" | "bad";

/* ------------------------------------------------------------------ */
/* Effets visuels/sonores (fx) : décrivent OÙ les cartes vont.          */
/* La face d'une carte n'est incluse que si le destinataire peut la voir.*/
/* ------------------------------------------------------------------ */
export type SoundName =
  | "draw"
  | "place"
  | "flip"
  | "deal"
  | "shuffle"
  | "success"
  | "fail"
  | "lock"
  | "turn"
  | "effect"
  | "peek"
  | "swap"
  | "win"
  | "join";

export type FxLoc =
  | { readonly z: "pile" }
  | { readonly z: "discard" }
  | { readonly z: "held" }
  | { readonly z: "slot"; readonly playerId: string; readonly slot: number };

export interface FxMove {
  readonly from: FxLoc;
  readonly to: FxLoc;
  readonly card?: CardFace;
}

export interface FxFlash {
  readonly loc: FxLoc;
  readonly tone: EventTone;
  readonly icon?: string;
}

export interface Fx {
  readonly sound?: SoundName;
  readonly moves?: readonly FxMove[];
  /** Décalage (ms) entre deux mouvements d'un même fx (ex. distribution). */
  readonly stagger?: number;
  readonly flashes?: readonly FxFlash[];
  readonly banner?: string;
  readonly turnOf?: string;
}

export interface ChatMessage {
  readonly from: string;
  readonly name: string;
  readonly text: string;
  readonly at: number;
}

export type ServerMessage =
  | { readonly t: "state"; readonly view: GameView }
  | { readonly t: "event"; readonly text: string; readonly tone: EventTone }
  | { readonly t: "fx"; readonly fx: Fx }
  | { readonly t: "chat"; readonly message: ChatMessage; readonly history?: boolean }
  | { readonly t: "rejected"; readonly reason: string }
  | { readonly t: "fatal"; readonly reason: string };

/** Codes de fermeture WebSocket applicatifs. */
export const CLOSE_CODES = {
  roomNotFound: 4004,
  roomTaken: 4009,
  roomFull: 4010,
  gameInProgress: 4011,
  badRequest: 4000,
} as const;
