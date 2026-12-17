/**
 * GoF Observer : le Game (sujet) notifie les observateurs (une connexion PartyServer = un observateur).
 * Chaque observateur calcule SA PROPRE vue filtrée (état ET effets visuels) : aucune donnée cachée n'est diffusée à tous.
 */
import type { ChatMessage, EventTone } from "../../../shared/protocol";
import type { Game } from "../Game";
import type { FxRec } from "../types";

export interface GameEvent {
  readonly text: string;
  readonly tone: EventTone;
}

export interface GameObserver {
  readonly playerId: string;
  onStateChanged(game: Game): void;
  onEvent(event: GameEvent): void;
  onFx(fx: FxRec): void;
  onChat(message: ChatMessage, history: boolean): void;
}

export class GameSubject {
  private readonly observers = new Set<GameObserver>();

  attach(observer: GameObserver): void {
    this.observers.add(observer);
  }

  detach(observer: GameObserver): void {
    this.observers.delete(observer);
  }

  get size(): number {
    return this.observers.size;
  }

  notifyState(game: Game): void {
    for (const o of this.observers) o.onStateChanged(game);
  }

  notifyEvent(event: GameEvent): void {
    for (const o of this.observers) o.onEvent(event);
  }

  notifyFx(fx: FxRec): void {
    for (const o of this.observers) o.onFx(fx);
  }

  notifyChat(message: ChatMessage): void {
    for (const o of this.observers) o.onChat(message, false);
  }
}
