/**
 * Comportement commun aux phases de jeu actives (PlayerTurn et FinalTurn) :
 * pioche/défausse, échange, débarrassage hors tour, effets, timeouts.
 */
import { cardLabel } from "../../../shared/cards";
import type { EffectTarget, PileSource, TurnStep } from "../../../shared/protocol";
import { PAIR_FAIL_REVEAL_MS } from "../../../shared/protocol";
import type { Game } from "../Game";
import type { TurnContext } from "../types";
import { PUBLIC_VIEWER, RuleError, discardLoc, heldLoc, pileLoc, slotLoc } from "../types";
import { GameState } from "./GameState";

export abstract class InPlayState extends GameState {
  /** Termine le tour du joueur actif et passe au suivant (ou à la fin de partie). */
  abstract endTurn(g: Game): void;

  protected requireTurn(g: Game, actor: string, step: TurnStep): TurnContext {
    if (g.pendingEffect) throw new RuleError("Un effet de carte est en cours de résolution.");
    const t = g.turn;
    if (!t || t.playerId !== actor) throw new RuleError("Ce n'est pas votre tour.");
    if (t.step !== step) {
      throw new RuleError(step === "choose" ? "Vous avez déjà pioché." : "Piochez d'abord une carte.");
    }
    return t;
  }

  override draw(g: Game, actor: string, source: PileSource): void {
    const t = this.requireTurn(g, actor, "choose");
    if (source === "discard" && g.player(actor).filledSlots().length === 0) {
      throw new RuleError("Vous n'avez aucune carte à échanger.");
    }
    const card = source === "pile" ? g.drawFromPile() : g.takeDiscardTop();
    if (!card) throw new RuleError(source === "pile" ? "La pioche est vide." : "La défausse est vide.");
    t.step = "holding";
    t.held = { card, source };
    g.fx({
      sound: "draw",
      // Carte de la pioche : face visible pendant le vol uniquement pour le joueur actif.
      moves: [{ from: source === "pile" ? pileLoc : discardLoc, to: heldLoc, card, visibleTo: source === "pile" ? actor : "all" }],
    });
    const name = g.player(actor).name;
    g.log(source === "pile" ? `${name} pioche une carte.` : `${name} prend ${cardLabel(card)} dans la défausse.`);
  }

  override swap(g: Game, actor: string, slot: number): void {
    const t = this.requireTurn(g, actor, "holding");
    const held = t.held;
    if (!held) throw new RuleError("Aucune carte en main.");
    const p = g.player(actor);
    const old = p.replaceAt(slot, held.card);
    t.held = null;
    g.fx({
      sound: "place",
      moves: [
        // L'emplacement exact est public : c'est ce qui permet de « suivre » une carte.
        { from: heldLoc, to: slotLoc(actor, slot), card: held.card, visibleTo: held.source === "discard" ? "all" : actor },
        { from: slotLoc(actor, slot), to: discardLoc, card: old, visibleTo: "all" },
      ],
    });
    g.log(`${p.name} échange sa carte n°${slot + 1} et défausse ${cardLabel(old)}.`);
    this.finishWith(g, actor, old);
  }

  override discardHeld(g: Game, actor: string): void {
    const t = this.requireTurn(g, actor, "holding");
    const held = t.held;
    if (!held) throw new RuleError("Aucune carte en main.");
    if (held.source === "discard") {
      throw new RuleError("Une carte prise dans la défausse doit être échangée avec une carte de votre jeu.");
    }
    t.held = null;
    g.fx({ sound: "place", moves: [{ from: heldLoc, to: discardLoc, card: held.card, visibleTo: "all" }] });
    g.log(`${g.player(actor).name} défausse directement ${cardLabel(held.card)}.`);
    this.finishWith(g, actor, held.card);
  }

  private finishWith(g: Game, actor: string, card: Parameters<Game["placeOnDiscard"]>[0]): void {
    const pending = g.placeOnDiscard(card, actor, "endTurn");
    if (!pending) this.endTurn(g);
  }

  override pair(g: Game, actor: string, slot: number, discardVersion: number): void {
    if (g.pendingEffect) throw new RuleError("Un effet de carte est en cours de résolution.");
    if (g.turn?.playerId === actor) throw new RuleError("Le débarrassage se fait hors de votre tour.");
    const p = g.player(actor);
    if (p.closed) throw new RuleError("Votre jeu est fermé.");
    // Arbitrage des tentatives simultanées : seul le premier message reçu sur une défausse donnée est évalué.
    if (discardVersion !== g.discardVersion) throw new RuleError("Trop tard : la défausse a changé.");
    const top = g.discardTop();
    if (!top) throw new RuleError("La défausse est vide.");
    const card = p.cardAt(slot);
    if (card.rank === top.rank) {
      p.removeAt(slot);
      g.fx({
        sound: "success",
        moves: [{ from: slotLoc(actor, slot), to: discardLoc, card, visibleTo: "all" }],
        flashes: [{ loc: slotLoc(actor, slot), tone: "good", icon: "✓" }],
      });
      g.log(`${p.name} se débarrasse de ${cardLabel(card)} : paire réussie !`, "good");
      g.placeOnDiscard(card, actor, "resume");
    } else {
      g.forgetCard(card.id);
      // La carte tentée reste face visible quelques secondes (le joueur peut la mémoriser).
      g.reveal(PUBLIC_VIEWER, card.id, PAIR_FAIL_REVEAL_MS);
      g.fx({ sound: "fail", flashes: [{ loc: slotLoc(actor, slot), tone: "bad", icon: "✗" }] });
      const penalty = g.drawFromPile();
      if (penalty) {
        const at = p.addCard(penalty);
        g.fx({ sound: "draw", moves: [{ from: pileLoc, to: slotLoc(actor, at) }] });
      }
      g.log(
        `${p.name} tente une paire avec ${cardLabel(card)} sur ${cardLabel(top)} : raté, +1 carte.`,
        "bad",
      );
    }
  }

  override resolveEffect(g: Game, actor: string, target: EffectTarget): void {
    const pe = g.pendingEffect;
    if (!pe || pe.ownerId !== actor) throw new RuleError("Aucun effet à résoudre.");
    g.effects.get(pe.kind).apply(g, actor, target);
    this.afterEffect(g);
  }

  override skipEffect(g: Game, actor: string): void {
    const pe = g.pendingEffect;
    if (!pe || pe.ownerId !== actor) throw new RuleError("Aucun effet à résoudre.");
    g.log(`${g.player(actor).name} renonce à l'effet.`);
    this.afterEffect(g);
  }

  private afterEffect(g: Game): void {
    const pe = g.pendingEffect;
    g.pendingEffect = null;
    if (!pe) return;
    if (pe.then === "endTurn") {
      this.endTurn(g);
    } else if (g.turn) {
      g.turn.step = g.turn.held ? "holding" : "choose";
      g.turn.deadline = g.now() + g.actionMs;
    }
  }

  /** Timeouts : effet en attente, puis tour inactif -> stratégie d'action aléatoire. */
  override tick(g: Game, now: number): boolean {
    const pe = g.pendingEffect;
    if (pe && now >= pe.deadline) {
      const target = g.effects.get(pe.kind).randomTarget(g, pe.ownerId, g.rng);
      g.log(`Temps écoulé : effet résolu automatiquement pour ${g.player(pe.ownerId).name}.`);
      if (target) {
        try {
          this.resolveEffect(g, pe.ownerId, target);
          return true;
        } catch {
          /* cible devenue invalide : on passe */
        }
      }
      this.skipEffect(g, pe.ownerId);
      return true;
    }
    const t = g.turn;
    if (!pe && t && now >= t.deadline) {
      g.log(`Temps écoulé : action aléatoire pour ${g.player(t.playerId).name}.`, "bad");
      for (let guard = 0; guard < 3 && g.turn === t && !g.pendingEffect && t.step !== "resolving"; guard++) {
        const cmd = g.timeoutStrategy.nextTurnCommand(g, t.playerId);
        try {
          if (!cmd) throw new RuleError("Aucune action possible.");
          cmd.execute(g, t.playerId);
        } catch {
          // Aucune action valide (pioche et défausse vides…) : on rend la carte tenue et on passe le tour.
          if (t.held) {
            g.fx({ sound: "place", moves: [{ from: heldLoc, to: discardLoc, card: t.held.card, visibleTo: "all" }] });
            g.discard.push(t.held.card); // sans effet : la carte n'a pas été « jouée »
            g.discardVersion++;
            t.held = null;
          }
          this.endTurn(g);
          break;
        }
      }
      // Un effet déclenché par l'action automatique sera lui-même résolu à son échéance.
      return true;
    }
    return false;
  }

  override deadline(g: Game): number | null {
    return g.pendingEffect?.deadline ?? g.turn?.deadline ?? null;
  }
}
