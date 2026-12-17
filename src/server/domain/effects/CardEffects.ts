/**
 * GoF Strategy : un effet par carte spéciale, interchangeable via le registre.
 * Les effets ne s'appliquent qu'après une pose sur la défausse (voir Game.placeOnDiscard).
 */
import type { EffectKind } from "../../../shared/cards";
import type { EffectTarget, SlotRef } from "../../../shared/protocol";
import type { Game } from "../Game";
import type { Player } from "../Player";
import type { Rng } from "../types";
import { pickRandom, pileLoc, RuleError, slotLoc, type FxMoveRec } from "../types";

export interface CardEffectStrategy {
  readonly kind: EffectKind;
  hasValidTarget(g: Game, ownerId: string): boolean;
  apply(g: Game, ownerId: string, target: EffectTarget): void;
  randomTarget(g: Game, ownerId: string, rng: Rng): EffectTarget | null;
}

/** Un jeu fermé est verrouillé contre toute modification. */
const modifiable = (g: Game): Player[] => g.players.filter((p) => !p.closed);

function requireModifiable(g: Game, playerId: string): Player {
  const p = g.player(playerId);
  if (p.closed) throw new RuleError(`Le jeu de ${p.name} est fermé.`);
  return p;
}

/** As (1 carte) et 2 (2 cartes) : le joueur ciblé pioche face cachée. */
class ForceDrawEffect implements CardEffectStrategy {
  constructor(
    readonly kind: EffectKind,
    private readonly count: number,
  ) {}

  hasValidTarget(g: Game): boolean {
    return modifiable(g).length > 0;
  }

  apply(g: Game, ownerId: string, target: EffectTarget): void {
    if (target.kind !== "player") throw new RuleError("Choisissez un joueur.");
    const victim = requireModifiable(g, target.playerId);
    let drawn = 0;
    const moves: FxMoveRec[] = [];
    for (let i = 0; i < this.count; i++) {
      const c = g.drawFromPile();
      if (!c) break;
      moves.push({ from: pileLoc, to: slotLoc(victim.id, victim.addCard(c)) });
      drawn++;
    }
    g.fx({ sound: "draw", moves, stagger: 280 });
    g.log(`${g.player(ownerId).name} fait piocher ${drawn} carte(s) à ${victim.name}.`, "bad");
  }

  randomTarget(g: Game, ownerId: string, rng: Rng): EffectTarget | null {
    const others = modifiable(g).filter((p) => p.id !== ownerId);
    const p = pickRandom(others.length ? others : modifiable(g), rng);
    return p ? { kind: "player", playerId: p.id } : null;
  }
}

/** 8 : échange 1 carte entre 2 joueurs différents. */
class SwapBetweenPlayersEffect implements CardEffectStrategy {
  readonly kind = "eight" as const;

  private candidates(g: Game): Player[] {
    return modifiable(g).filter((p) => p.filledSlots().length > 0);
  }

  hasValidTarget(g: Game): boolean {
    return this.candidates(g).length >= 2;
  }

  apply(g: Game, ownerId: string, target: EffectTarget): void {
    if (target.kind !== "swap") throw new RuleError("Choisissez 2 cartes de 2 joueurs différents.");
    const { a, b } = target;
    if (a.playerId === b.playerId) throw new RuleError("Les 2 cartes doivent appartenir à 2 joueurs différents.");
    const pa = requireModifiable(g, a.playerId);
    const pb = requireModifiable(g, b.playerId);
    const ca = pa.cardAt(a.slot);
    const cb = pb.cardAt(b.slot);
    pa.slots[a.slot] = cb;
    pb.slots[b.slot] = ca;
    // Les cartes changent de propriétaire : les révélations temporaires sur elles sont annulées.
    g.forgetCard(ca.id);
    g.forgetCard(cb.id);
    const la = slotLoc(pa.id, a.slot);
    const lb = slotLoc(pb.id, b.slot);
    g.fx({
      sound: "swap",
      moves: [
        { from: la, to: lb },
        { from: lb, to: la },
      ],
      flashes: [la, lb].map((loc) => ({ loc, tone: "info" as const, icon: "⇄" })),
    });
    g.log(
      `${g.player(ownerId).name} échange la carte n°${a.slot + 1} de ${pa.name} avec la carte n°${b.slot + 1} de ${pb.name}.`,
    );
  }

  randomTarget(g: Game, _ownerId: string, rng: Rng): EffectTarget | null {
    const c = this.candidates(g);
    const pa = pickRandom(c, rng);
    if (!pa) return null;
    const pb = pickRandom(c.filter((p) => p !== pa), rng);
    if (!pb) return null;
    const ref = (p: Player): SlotRef => ({ playerId: p.id, slot: pickRandom(p.filledSlots(), rng) ?? 0 });
    return { kind: "swap", a: ref(pa), b: ref(pb) };
  }
}

/** Dame : regarder 1 carte de n'importe quel joueur (révélée au seul poseur). */
class PeekEffect implements CardEffectStrategy {
  readonly kind = "queen" as const;

  hasValidTarget(g: Game): boolean {
    return g.players.some((p) => p.filledSlots().length > 0);
  }

  apply(g: Game, ownerId: string, target: EffectTarget): void {
    if (target.kind !== "slot") throw new RuleError("Choisissez une carte à regarder.");
    const p = g.player(target.ref.playerId);
    const card = p.cardAt(target.ref.slot);
    g.reveal(ownerId, card.id, g.visibleMs);
    g.fx({ sound: "peek", flashes: [{ loc: slotLoc(p.id, target.ref.slot), tone: "info", icon: "👁" }] });
    g.log(`${g.player(ownerId).name} regarde la carte n°${target.ref.slot + 1} de ${p.name}.`);
  }

  randomTarget(g: Game, ownerId: string, rng: Rng): EffectTarget | null {
    const owners = g.players.filter((p) => p.filledSlots().length > 0);
    const p = pickRandom(owners.filter((x) => x.id !== ownerId), rng) ?? pickRandom(owners, rng);
    const slot = p ? pickRandom(p.filledSlots(), rng) : undefined;
    return p && slot !== undefined ? { kind: "slot", ref: { playerId: p.id, slot } } : null;
  }
}

export class EffectRegistry {
  private readonly map = new Map<EffectKind, CardEffectStrategy>();

  register(effect: CardEffectStrategy): this {
    this.map.set(effect.kind, effect);
    return this;
  }

  get(kind: EffectKind): CardEffectStrategy {
    const e = this.map.get(kind);
    if (!e) throw new RuleError(`Effet inconnu : ${kind}`);
    return e;
  }

  static standard(): EffectRegistry {
    return new EffectRegistry()
      .register(new ForceDrawEffect("ace", 1))
      .register(new ForceDrawEffect("two", 2))
      .register(new SwapBetweenPlayersEffect())
      .register(new PeekEffect());
  }
}
