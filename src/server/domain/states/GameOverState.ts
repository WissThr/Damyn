import { CLOSER_MAX_SCORE } from "../../../shared/protocol";
import type { Game } from "../Game";
import type { Player } from "../Player";
import { requireHost, GameState } from "./GameState";

export interface FinalResult {
  /** ids du 1er au dernier */
  readonly ranking: string[];
  readonly winners: string[];
  readonly closerPenalized: boolean;
}

/**
 * Classement : le score le plus bas gagne, SAUF si celui qui a fermé a plus de
 * CLOSER_MAX_SCORE points : il perd automatiquement et finit dernier.
 */
export function computeResult(players: readonly Player[], closerId: string | null): FinalResult {
  const closer = players.find((p) => p.id === closerId);
  const closerPenalized = !!closer && closer.score() > CLOSER_MAX_SCORE;
  const contenders = players.filter((p) => !(closerPenalized && p === closer));
  const sorted = [...contenders].sort((a, b) => a.score() - b.score()); // tri stable : ordre de table en cas d'égalité
  const ranking = sorted.map((p) => p.id);
  if (closerPenalized && closer) ranking.push(closer.id);
  const best = Math.min(...contenders.map((p) => p.score()));
  const winners = contenders.filter((p) => p.score() === best).map((p) => p.id);
  return { ranking, winners, closerPenalized };
}

export class GameOverState extends GameState {
  readonly phase = "over" as const;

  override onEnter(g: Game): void {
    g.turn = null;
    g.pendingEffect = null;
    g.reveals = [];
    const result = computeResult(g.players, g.closerId);
    g.ranking = result.ranking;
    g.winners = result.winners;
    g.closerPenalized = result.closerPenalized;

    if (result.closerPenalized && g.closerId) {
      const c = g.player(g.closerId);
      g.log(
        `${c.name} a fermé avec ${c.score()} points (plus de ${CLOSER_MAX_SCORE}) : perdu d'office, dernière place !`,
        "bad",
      );
    }
    const winners = g.players.filter((p) => g.winners.includes(p.id));
    const names = winners.map((p) => p.name).join(", ");
    const best = winners[0]?.score() ?? 0;
    g.fx({ sound: "win", banner: `🏆 ${names} gagne avec ${best} pt${best > 1 ? "s" : ""} !` });
    g.log(`Partie terminée ! Victoire de ${names} avec ${best} point(s).`, "good");
  }

  override restart(g: Game, actor: string): void {
    requireHost(g, actor);
    g.resetToLobby();
    g.log("Retour au salon.");
  }
}
