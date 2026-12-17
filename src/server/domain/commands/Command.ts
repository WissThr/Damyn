/**
 * GoF Command : chaque action joueur est un objet autonome, validé puis exécuté contre le Game.
 * Les mêmes objets sont produits par le parseur réseau ET par la stratégie de timeout.
 */
import type { EffectTarget, PileSource, Settings } from "../../../shared/protocol";
import type { Game } from "../Game";

export interface Command {
  readonly name: string;
  /** true si la commande ne modifie pas l'état de jeu (pas de renvoi de la vue). */
  readonly silent?: boolean;
  execute(game: Game, actorId: string): void;
}

export class UpdateSettingsCommand implements Command {
  readonly name = "settings";
  constructor(private readonly settings: Settings) {}
  execute(g: Game, actor: string): void {
    g.state.updateSettings(g, actor, this.settings);
  }
}

export class StartGameCommand implements Command {
  readonly name = "start";
  execute(g: Game, actor: string): void {
    g.state.start(g, actor);
  }
}

export class MemorizeCommand implements Command {
  readonly name = "memorize";
  constructor(private readonly slots: readonly [number, number]) {}
  execute(g: Game, actor: string): void {
    g.state.memorize(g, actor, this.slots);
  }
}

/** Piocher dans la pioche ou prendre la carte du dessus de la défausse. */
export class DrawCommand implements Command {
  readonly name = "draw";
  constructor(readonly source: PileSource) {}
  execute(g: Game, actor: string): void {
    g.state.draw(g, actor, this.source);
  }
}

/** Échanger la carte tenue avec une carte de son jeu (l'ancienne part sur la défausse). */
export class SwapCommand implements Command {
  readonly name = "swap";
  constructor(readonly slot: number) {}
  execute(g: Game, actor: string): void {
    g.state.swap(g, actor, this.slot);
  }
}

/** Défausser directement la carte tenue. */
export class DiscardHeldCommand implements Command {
  readonly name = "discard";
  execute(g: Game, actor: string): void {
    g.state.discardHeld(g, actor);
  }
}

export class CloseGameCommand implements Command {
  readonly name = "close";
  execute(g: Game, actor: string): void {
    g.state.close(g, actor);
  }
}

/** Tentative de débarrassage (paire) sur la carte du dessus de la défausse. */
export class PairAttemptCommand implements Command {
  readonly name = "pair";
  constructor(
    private readonly slot: number,
    private readonly discardVersion: number,
  ) {}
  execute(g: Game, actor: string): void {
    g.state.pair(g, actor, this.slot, this.discardVersion);
  }
}

export class ResolveEffectCommand implements Command {
  readonly name = "effect";
  constructor(private readonly target: EffectTarget) {}
  execute(g: Game, actor: string): void {
    g.state.resolveEffect(g, actor, this.target);
  }
}

export class SkipEffectCommand implements Command {
  readonly name = "skipEffect";
  execute(g: Game, actor: string): void {
    g.state.skipEffect(g, actor);
  }
}

export class RestartCommand implements Command {
  readonly name = "restart";
  execute(g: Game, actor: string): void {
    g.state.restart(g, actor);
  }
}

/** Message de chat : autorisé dans toutes les phases, ne modifie pas l'état de jeu. */
export class ChatCommand implements Command {
  readonly name = "chat";
  readonly silent = true;
  constructor(private readonly text: string) {}
  execute(g: Game, actor: string): void {
    g.chat(actor, this.text);
  }
}
