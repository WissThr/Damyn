import type { Settings } from "../../../shared/protocol";
import { RoundFactory } from "../factories";
import type { Game } from "../Game";
import { HAND_SIZE } from "../../../shared/protocol";
import { RuleError, discardLoc, pileLoc, slotLoc, type FxMoveRec } from "../types";
import { GameState, requireHost } from "./GameState";
import { MemorizePhaseState } from "./MemorizePhaseState";

export class LobbyState extends GameState {
  readonly phase = "lobby" as const;

  override updateSettings(g: Game, actor: string, s: Settings): void {
    requireHost(g, actor);
    g.updateSettings(s);
  }

  override start(g: Game, actor: string): void {
    requireHost(g, actor);
    g.players = g.players.filter((p) => p.connected);
    if (g.players.length < 2) throw new RuleError("Il faut au moins 2 joueurs.");
    const { pile, discard } = RoundFactory.deal(g.players, g.rng);
    g.pile = pile;
    g.discard = discard;
    g.discardVersion++;
    // Animation de distribution : carte par carte, joueur par joueur, comme à une vraie table.
    const moves: FxMoveRec[] = [];
    for (let i = 0; i < HAND_SIZE; i++) for (const p of g.players) moves.push({ from: pileLoc, to: slotLoc(p.id, i) });
    const first = discard[0];
    if (first) moves.push({ from: pileLoc, to: discardLoc, card: first, visibleTo: "all" });
    g.fx({ sound: "deal", moves, stagger: 70, banner: "Distribution !" });
    g.reveals = [];
    g.closerId = null;
    g.winners = [];
    g.ranking = [];
    g.closerPenalized = false;
    g.log("La partie commence ! Choisissez 2 cartes à mémoriser.", "good");
    g.transitionTo(new MemorizePhaseState());
  }
}
