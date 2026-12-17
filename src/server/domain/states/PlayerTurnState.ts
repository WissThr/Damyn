import type { Game } from "../Game";
import { slotLoc } from "../types";
import { FinalTurnState } from "./FinalTurnState";
import { InPlayState } from "./InPlayState";

export class PlayerTurnState extends InPlayState {
  readonly phase = "turn" as const;

  constructor(private readonly firstPlayerId: string) {
    super();
  }

  override onEnter(g: Game): void {
    g.startTurn(this.firstPlayerId);
  }

  /** Option A : annoncer la fermeture = action complète du tour. */
  override close(g: Game, actor: string): void {
    this.requireTurn(g, actor, "choose");
    const p = g.player(actor);
    p.closed = true;
    g.closerId = actor;
    g.fx({
      sound: "lock",
      banner: `🔒 ${p.name} ferme son jeu !`,
      flashes: p.filledSlots().map((s) => ({ loc: slotLoc(actor, s), tone: "info" as const, icon: "🔒" })),
    });
    g.log(`${p.name} annonce la fermeture ! Chaque autre joueur joue un dernier tour.`, "good");
    const queue: string[] = [];
    for (let q = g.nextPlayerAfter(actor); q.id !== actor; q = g.nextPlayerAfter(q.id)) queue.push(q.id);
    g.transitionTo(new FinalTurnState(queue));
  }

  override endTurn(g: Game): void {
    const current = g.turn?.playerId;
    if (!current) return;
    g.startTurn(g.nextPlayerAfter(current).id);
  }
}
