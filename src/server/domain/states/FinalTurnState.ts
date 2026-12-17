import type { Game } from "../Game";
import { RuleError } from "../types";
import { GameOverState } from "./GameOverState";
import { InPlayState } from "./InPlayState";

/** Dernier tour de chaque joueur après l'annonce de fermeture. */
export class FinalTurnState extends InPlayState {
  readonly phase = "final" as const;

  constructor(private readonly queue: string[]) {
    super();
  }

  get remaining(): readonly string[] {
    return this.queue;
  }

  override onEnter(g: Game): void {
    const first = this.queue[0];
    if (first) g.startTurn(first);
    else g.transitionTo(new GameOverState());
  }

  override close(): void {
    throw new RuleError("La fermeture a déjà été annoncée.");
  }

  override endTurn(g: Game): void {
    this.queue.shift();
    const next = this.queue[0];
    if (next) g.startTurn(next);
    else g.transitionTo(new GameOverState());
  }
}
