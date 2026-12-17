/**
 * Projection de l'état complet vers la vue AUTORISÉE d'un joueur donné.
 * C'est la barrière de confidentialité : une carte face cachée n'est jamais sérialisée
 * (ni rang, ni couleur, ni id), sauf révélation explicite pour CE joueur.
 */
import type { CardFace } from "../../shared/cards";
import type { Fx, FxMove, GameView, HeldView, PlayerView, SlotView } from "../../shared/protocol";
import type { Game } from "./Game";
import type { Card, FxRec } from "./types";
import { PUBLIC_VIEWER } from "./types";
import { MemorizePhaseState } from "./states/MemorizePhaseState";

const face = (c: Card): CardFace => ({ rank: c.rank, suit: c.suit });

export class ViewProjector {
  /** Filtre un effet visuel pour un joueur : la face n'est jointe que s'il a le droit de la voir. */
  static projectFx(fx: FxRec, viewerId: string): Fx {
    const { moves, ...rest } = fx;
    if (!moves) return rest;
    const projected: FxMove[] = moves.map((m) =>
      m.card && (m.visibleTo === "all" || m.visibleTo === viewerId)
        ? { from: m.from, to: m.to, card: face(m.card) }
        : { from: m.from, to: m.to },
    );
    return { ...rest, moves: projected };
  }

  static project(g: Game, viewerId: string): GameView {
    const now = g.now();
    const over = g.state.phase === "over";
    const visibleToViewer = new Set(
      g.reveals
        .filter((r) => (r.viewerId === viewerId || r.viewerId === PUBLIC_VIEWER) && r.until > now)
        .map((r) => r.cardId),
    );

    const players: PlayerView[] = g.players.map((p) => {
      const slots: SlotView[] = p.slots.map((c) => {
        if (!c) return { empty: true };
        if (over) return { empty: false, card: face(c) };
        if (visibleToViewer.has(c.id)) return { empty: false, card: face(c), peek: true };
        return { empty: false };
      });
      return {
        id: p.id,
        name: p.name,
        connected: p.connected,
        closed: p.closed,
        memorizeChosen: p.memorizeUntil !== null,
        memorizeDone: p.memorizeDone,
        slots,
        ...(over ? { score: p.score() } : {}),
      };
    });

    let held: HeldView | null = null;
    const t = g.turn;
    if (t?.held) {
      // Une carte prise dans la défausse était déjà publique ; une carte de la pioche n'est vue que par le joueur actif.
      const canSee = t.held.source === "discard" || t.playerId === viewerId;
      held = canSee ? { source: t.held.source, card: face(t.held.card) } : { source: t.held.source };
    }

    let deadline: number | null = g.pendingEffect?.deadline ?? t?.deadline ?? null;
    if (g.state instanceof MemorizePhaseState) {
      const me = g.players.find((p) => p.id === viewerId);
      deadline = me?.memorizeUntil ?? g.state.publicDeadline;
    }

    const top = g.discardTop();
    return {
      roomCode: g.code,
      you: viewerId,
      hostId: g.hostId,
      phase: g.state.phase,
      settings: g.settings,
      players,
      pileCount: g.pile.length,
      discardCount: g.discard.length,
      discardTop: top ? face(top) : null,
      discardVersion: g.discardVersion,
      activePlayerId: t?.playerId ?? null,
      turnStep: t?.step ?? null,
      held,
      pendingEffect: g.pendingEffect ? { ownerId: g.pendingEffect.ownerId, kind: g.pendingEffect.kind } : null,
      deadline,
      closerId: g.closerId,
      winners: g.winners,
      ranking: g.ranking,
      closerPenalized: g.closerPenalized,
      serverNow: now,
    };
  }
}
