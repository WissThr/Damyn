/**
 * Contexte du pattern State : détient l'état complet (source de vérité unique) et délègue
 * le comportement à l'état courant (`this.state`).
 */
import { EFFECT_LABELS, cardLabel, effectKindOf } from "../../shared/cards";
import type { ChatMessage, EventTone, Settings } from "../../shared/protocol";
import { CHAT_MAX_LENGTH, DEFAULT_SETTINGS, MAX_PLAYERS, MAX_NAME_LENGTH, SETTINGS_LIMITS } from "../../shared/protocol";
import type { Command } from "./commands/Command";
import { EffectRegistry } from "./effects/CardEffects";
import { PlayerFactory } from "./factories";
import { GameSubject, type GameEvent } from "./observer/GameSubject";
import type { Player } from "./Player";
import type { GameState } from "./states/GameState";
import { LobbyState } from "./states/LobbyState";
import { RandomTimeoutStrategy, type TimeoutStrategy } from "./strategies/TimeoutStrategy";
import type { AfterEffect, Card, FxRec, PendingEffect, Reveal, Rng, TurnContext } from "./types";
import { RuleError, pileLoc, shuffleInPlace } from "./types";

type Outgoing =
  | { readonly k: "log"; readonly e: GameEvent }
  | { readonly k: "fx"; readonly fx: FxRec }
  | { readonly k: "chat"; readonly m: ChatMessage };

const CHAT_HISTORY = 40;
const CHAT_MIN_INTERVAL_MS = 400;

export interface GameDeps {
  readonly rng: Rng;
  readonly now: () => number;
  readonly timeoutStrategy?: TimeoutStrategy;
  readonly effects?: EffectRegistry;
}

export class Game {
  readonly subject = new GameSubject();
  readonly rng: Rng;
  readonly now: () => number;
  readonly timeoutStrategy: TimeoutStrategy;
  readonly effects: EffectRegistry;

  players: Player[] = [];
  hostId = "";
  settings: Settings = DEFAULT_SETTINGS;
  pile: Card[] = [];
  discard: Card[] = [];
  discardVersion = 0;
  reveals: Reveal[] = [];
  turn: TurnContext | null = null;
  pendingEffect: PendingEffect | null = null;
  closerId: string | null = null;
  winners: string[] = [];
  ranking: string[] = [];
  closerPenalized = false;
  state: GameState;

  chatHistory: ChatMessage[] = [];
  private readonly lastChatAt = new Map<string, number>();
  private outbox: Outgoing[] = [];

  constructor(
    readonly code: string,
    deps: GameDeps,
  ) {
    this.rng = deps.rng;
    this.now = deps.now;
    this.timeoutStrategy = deps.timeoutStrategy ?? new RandomTimeoutStrategy();
    this.effects = deps.effects ?? EffectRegistry.standard();
    this.state = new LobbyState();
  }

  /* --------------------------- cycle de vie --------------------------- */

  transitionTo(state: GameState): void {
    this.state = state;
    state.onEnter(this);
  }

  /** Exécute une commande joueur. Lève RuleError si refusée. Notifie les observateurs ensuite. */
  execute(actorId: string, command: Command): void {
    this.requirePlayer(actorId);
    try {
      command.execute(this, actorId);
    } catch (e) {
      this.outbox = []; // action refusée : rien n'est annoncé
      throw e;
    }
    this.flush(!command.silent);
  }

  /** Avance les minuteurs (révélations, timeouts). À appeler à chaque échéance de `nextDeadline()`. */
  tick(): void {
    const now = this.now();
    const before = this.reveals.length;
    this.reveals = this.reveals.filter((r) => r.until > now);
    const stateChanged = this.state.tick(this, now);
    if (stateChanged || before !== this.reveals.length || this.outbox.length > 0) this.flush(true);
  }

  nextDeadline(): number | null {
    const candidates: number[] = this.reveals.map((r) => r.until);
    const d = this.state.deadline(this);
    if (d !== null) candidates.push(d);
    return candidates.length ? Math.min(...candidates) : null;
  }

  /**
   * Envoie dans l'ordre les journaux, effets visuels et messages de chat accumulés,
   * puis la vue filtrée à chaque observateur (le client anime fx -> état final).
   */
  flush(withState = true): void {
    const out = this.outbox;
    this.outbox = [];
    for (const o of out) {
      if (o.k === "log") this.subject.notifyEvent(o.e);
      else if (o.k === "fx") this.subject.notifyFx(o.fx);
      else this.subject.notifyChat(o.m);
    }
    if (withState) this.subject.notifyState(this);
  }

  log(text: string, tone: EventTone = "info"): void {
    this.outbox.push({ k: "log", e: { text, tone } });
  }

  /** Décrit une animation/un son ; filtrée par joueur au moment de l'envoi (ViewProjector.projectFx). */
  fx(rec: FxRec): void {
    this.outbox.push({ k: "fx", fx: rec });
  }

  chat(actorId: string, raw: string): void {
    const p = this.player(actorId);
    const text = raw
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, CHAT_MAX_LENGTH);
    if (!text) throw new RuleError("Message vide.");
    const now = this.now();
    if (now - (this.lastChatAt.get(actorId) ?? 0) < CHAT_MIN_INTERVAL_MS) throw new RuleError("Doucement sur le chat !");
    this.lastChatAt.set(actorId, now);
    const m: ChatMessage = { from: p.id, name: p.name, text, at: now };
    this.chatHistory = [...this.chatHistory.slice(-(CHAT_HISTORY - 1)), m];
    this.outbox.push({ k: "chat", m });
  }

  /* ----------------------------- joueurs ------------------------------ */

  get actionMs(): number {
    return this.settings.actionTps * 1000;
  }

  get visibleMs(): number {
    return this.settings.visibleTps * 1000;
  }

  hasPlayer(id: string): boolean {
    return this.players.some((p) => p.id === id);
  }

  player(id: string): Player {
    const p = this.players.find((x) => x.id === id);
    if (!p) throw new RuleError("Joueur inconnu.");
    return p;
  }

  private requirePlayer(id: string): void {
    this.player(id);
  }

  addPlayer(rawName: string): Player {
    if (this.state.phase !== "lobby") throw new RuleError("La partie a déjà commencé.");
    if (this.players.length >= MAX_PLAYERS) throw new RuleError("La partie est complète.");
    const base = sanitizeName(rawName) || "Joueur";
    let name = base;
    for (let i = 2; this.players.some((p) => p.name === name); i++) name = `${base.slice(0, MAX_NAME_LENGTH - 2)}${i}`;
    const p = PlayerFactory.create(this.rng, name);
    this.players.push(p);
    if (!this.hostId) this.hostId = p.id;
    this.log(`${p.name} a rejoint la partie.`);
    this.fx({ sound: "join" });
    return p;
  }

  reconnect(id: string): void {
    const p = this.player(id);
    if (!p.connected) {
      p.connected = true;
      this.log(`${p.name} est de retour.`);
    }
  }

  disconnect(id: string): void {
    const p = this.players.find((x) => x.id === id);
    if (!p) return;
    if (this.state.phase === "lobby") {
      this.players = this.players.filter((x) => x !== p);
      this.log(`${p.name} a quitté le salon.`);
    } else {
      p.connected = false;
      this.log(`${p.name} s'est déconnecté (actions automatiques).`, "bad");
    }
    if (this.hostId === id) {
      const next = this.players.find((x) => x.connected && x.id !== id);
      this.hostId = next?.id ?? this.players[0]?.id ?? "";
      if (next) this.log(`${next.name} devient l'hôte.`);
    }
    this.flush();
  }

  updateSettings(settings: Settings): void {
    this.settings = {
      visibleTps: clamp(settings.visibleTps, SETTINGS_LIMITS.visibleTps.min, SETTINGS_LIMITS.visibleTps.max),
      actionTps: clamp(settings.actionTps, SETTINGS_LIMITS.actionTps.min, SETTINGS_LIMITS.actionTps.max),
    };
  }

  /* --------------------------- pioche / défausse --------------------------- */

  discardTop(): Card | null {
    return this.discard[this.discard.length - 1] ?? null;
  }

  /** Pioche une carte ; recycle la défausse (sauf la carte du dessus) si la pioche est vide. */
  drawFromPile(): Card | null {
    if (this.pile.length === 0) this.recycleDiscard();
    return this.pile.pop() ?? null;
  }

  private recycleDiscard(): void {
    if (this.discard.length <= 1) return;
    const top = this.discard.pop() as Card;
    this.pile = shuffleInPlace(this.discard, this.rng);
    this.discard = [top];
    this.fx({ sound: "shuffle", flashes: [{ loc: pileLoc, tone: "info", icon: "🔀" }], banner: "La défausse est mélangée" });
    this.log(`La pioche est vide : la défausse est mélangée (${this.pile.length} cartes).`);
  }

  takeDiscardTop(): Card | null {
    const c = this.discard.pop() ?? null;
    if (c) this.discardVersion++;
    return c;
  }

  /**
   * Pose une carte face visible sur la défausse. C'est le SEUL point d'entrée qui déclenche
   * un effet de carte spéciale. Retourne true si un effet est en attente de résolution.
   */
  placeOnDiscard(card: Card, ownerId: string, then: AfterEffect): boolean {
    this.discard.push(card);
    this.discardVersion++;
    this.forgetCard(card.id);
    const kind = effectKindOf(card);
    if (!kind) return false;
    const effect = this.effects.get(kind);
    if (!effect.hasValidTarget(this, ownerId)) {
      this.log(`Effet ${cardLabel(card)} sans cible possible : ignoré.`);
      return false;
    }
    this.pendingEffect = { ownerId, kind, then, deadline: this.now() + this.actionMs };
    if (this.turn) this.turn.step = "resolving";
    this.log(`${this.player(ownerId).name} active l'effet ${cardLabel(card)}.`, "good");
    this.fx({ sound: "effect", banner: `${this.player(ownerId).name} · ${EFFECT_LABELS[kind]}` });
    return true;
  }

  /** Une carte qui change de main/position n'est plus « connue » via une révélation temporaire. */
  forgetCard(cardId: string): void {
    this.reveals = this.reveals.filter((r) => r.cardId !== cardId);
  }

  reveal(viewerId: string, cardId: string, durationMs: number): void {
    this.reveals.push({ viewerId, cardId, until: this.now() + durationMs });
  }

  /* ------------------------------- tours ------------------------------- */

  startTurn(playerId: string): void {
    this.pendingEffect = null;
    this.turn = { playerId, step: "choose", held: null, deadline: this.now() + this.actionMs };
    this.log(`Au tour de ${this.player(playerId).name}.`);
    this.fx({ sound: "turn", turnOf: playerId });
  }

  nextPlayerAfter(playerId: string): Player {
    const i = this.players.findIndex((p) => p.id === playerId);
    return this.players[(i + 1) % this.players.length] as Player;
  }

  resetToLobby(): void {
    this.players = this.players.filter((p) => p.connected);
    for (const p of this.players) p.resetForRound();
    this.pile = [];
    this.discard = [];
    this.reveals = [];
    this.turn = null;
    this.pendingEffect = null;
    this.closerId = null;
    this.winners = [];
    this.ranking = [];
    this.closerPenalized = false;
    this.outbox = this.outbox.filter((o) => o.k !== "fx");
    this.transitionTo(new LobbyState());
  }
}

export function sanitizeName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f<>"'`&]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH);
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.round(n)));
}
