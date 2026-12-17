import type { Game } from "../Game";
import { requireHost, GameState } from "./GameState";

export class GameOverState extends GameState {
  readonly phase = "over" as const;

  override onEnter(g: Game): void {
    g.turn = null;
    g.pendingEffect = null;
    g.reveals = [];
    const scores = g.players.map((p) => p.score());
    const best = Math.min(...scores);
    g.winners = g.players.filter((p) => p.score() === best).map((p) => p.id);
    const names = g.players.filter((p) => g.winners.includes(p.id)).map((p) => p.name).join(", ");
    g.fx({ sound: "win", banner: `🏆 ${names} gagne avec ${best} pt${best > 1 ? "s" : ""} !` });
    g.log(`Partie terminée ! Victoire de ${names} avec ${best} point(s).`, "good");
  }

  override restart(g: Game, actor: string): void {
    requireHost(g, actor);
    g.resetToLobby();
    g.log("Retour au salon.");
  }
}
