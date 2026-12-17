/**
 * GoF State : chaque phase de partie implémente uniquement les actions qu'elle autorise.
 * Par défaut, toute action est refusée (sécurité : liste blanche par phase).
 */
import type { EffectTarget, Phase, PileSource, Settings } from "../../../shared/protocol";
import type { Game } from "../Game";
import { RuleError } from "../types";

export abstract class GameState {
  abstract readonly phase: Phase;

  onEnter(_game: Game): void {}

  /** Retourne true si l'état a changé. */
  tick(_game: Game, _now: number): boolean {
    return false;
  }

  /** Prochaine échéance gérée par cet état (epoch ms) ou null. */
  deadline(_game: Game): number | null {
    return null;
  }

  protected reject(): never {
    throw new RuleError("Action impossible dans cette phase de jeu.");
  }

  updateSettings(_g: Game, _actor: string, _s: Settings): void {
    this.reject();
  }
  start(_g: Game, _actor: string): void {
    this.reject();
  }
  memorize(_g: Game, _actor: string, _slots: readonly [number, number]): void {
    this.reject();
  }
  draw(_g: Game, _actor: string, _source: PileSource): void {
    this.reject();
  }
  swap(_g: Game, _actor: string, _slot: number): void {
    this.reject();
  }
  discardHeld(_g: Game, _actor: string): void {
    this.reject();
  }
  close(_g: Game, _actor: string): void {
    this.reject();
  }
  pair(_g: Game, _actor: string, _slot: number, _discardVersion: number): void {
    this.reject();
  }
  resolveEffect(_g: Game, _actor: string, _target: EffectTarget): void {
    this.reject();
  }
  skipEffect(_g: Game, _actor: string): void {
    this.reject();
  }
  restart(_g: Game, _actor: string): void {
    this.reject();
  }
}

export function requireHost(g: Game, actor: string): void {
  if (g.hostId !== actor) throw new RuleError("Seul l'hôte peut faire cela.");
}
