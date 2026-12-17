import { describe, expect, it } from "vitest";
import { cardValue } from "../src/shared/cards";
import { parseCommand } from "../src/server/domain/commands/CommandParser";
import { DeckFactory } from "../src/server/domain/factories";
import { Game } from "../src/server/domain/Game";
import type { Card, Rng } from "../src/server/domain/types";
import { ViewProjector } from "../src/server/domain/ViewProjector";
import { computeResult } from "../src/server/domain/states/GameOverState";

function seeded(seed = 42): Rng {
  let s = seed >>> 0;
  return {
    int(max) {
      s = (s * 1664525 + 1013904223) >>> 0;
      return max <= 1 ? 0 : s % max;
    },
  };
}

function setup(n = 3) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms: number) => (t += ms) };
  const g = new Game("ABCD", { rng: seeded(), now: clock.now });
  const ids = Array.from({ length: n }, (_, i) => g.addPlayer(`J${i}`).id);
  return { g, ids, clock };
}

const cmd = (m: object) => {
  const c = parseCommand(JSON.stringify(m));
  if (!c) throw new Error("bad command " + JSON.stringify(m));
  return c;
};

/** Lance la partie et termine la mémorisation. */
function toFirstTurn(n = 3) {
  const ctx = setup(n);
  const { g, ids, clock } = ctx;
  g.execute(ids[0]!, cmd({ t: "start" }));
  for (const id of ids) g.execute(id, cmd({ t: "memorize", slots: [0, 1] }));
  clock.advance(g.visibleMs + 1);
  g.tick();
  expect(g.state.phase).toBe("turn");
  return ctx;
}

const card = (rank: Card["rank"], suit: Card["suit"] = "S"): Card => ({ id: `t${rank}${suit}${Math.random()}`, rank, suit });

describe("Factory", () => {
  it("crée 52 cartes uniques", () => {
    const deck = DeckFactory.createShuffledDeck(seeded());
    expect(deck).toHaveLength(52);
    expect(new Set(deck.map((c) => `${c.rank}${c.suit}`)).size).toBe(52);
  });
  it("valeurs : roi rouge 0, roi noir 13", () => {
    expect(cardValue({ rank: 13, suit: "H" })).toBe(0);
    expect(cardValue({ rank: 13, suit: "C" })).toBe(13);
    expect(cardValue({ rank: 11, suit: "C" })).toBe(11);
  });
});

describe("Confidentialité", () => {
  it("aucune carte face cachée n'est sérialisée", () => {
    const { g, ids } = setup(2);
    g.execute(ids[0]!, cmd({ t: "start" }));
    const v = ViewProjector.project(g, ids[0]!);
    for (const p of v.players) for (const s of p.slots) expect(s.card).toBeUndefined();
    expect(JSON.stringify(v)).not.toMatch(/"id":"c\d/); // aucun id de carte
  });
  it("mémorisation : visible seulement pour soi et seulement pendant visibleTps", () => {
    const { g, ids, clock } = setup(2);
    g.execute(ids[0]!, cmd({ t: "start" }));
    g.execute(ids[0]!, cmd({ t: "memorize", slots: [0, 2] }));
    const mine = ViewProjector.project(g, ids[0]!).players[0]!;
    expect(mine.slots.filter((s) => s.card)).toHaveLength(2);
    const other = ViewProjector.project(g, ids[1]!).players[0]!;
    expect(other.slots.some((s) => s.card)).toBe(false);
    clock.advance(g.visibleMs + 1);
    g.tick();
    expect(ViewProjector.project(g, ids[0]!).players[0]!.slots.some((s) => s.card)).toBe(false);
  });
  it("carte piochée visible seulement par le joueur actif", () => {
    const { g } = toFirstTurn();
    const active = g.turn!.playerId;
    g.execute(active, cmd({ t: "draw", source: "pile" }));
    expect(ViewProjector.project(g, active).held?.card).toBeDefined();
    const other = g.players.find((p) => p.id !== active)!.id;
    expect(ViewProjector.project(g, other).held?.card).toBeUndefined();
  });
});

describe("Tour de jeu", () => {
  it("refuse une action hors tour", () => {
    const { g } = toFirstTurn();
    const other = g.players.find((p) => p.id !== g.turn!.playerId)!.id;
    expect(() => g.execute(other, cmd({ t: "draw", source: "pile" }))).toThrow(/pas votre tour/);
  });
  it("échange : l'ancienne carte part sur la défausse et le tour passe", () => {
    const { g } = toFirstTurn();
    const active = g.turn!.playerId;
    g.pile.push(card(5));
    g.player(active).slots[3] = card(6, "D");
    const old = g.player(active).slots[3]!;
    g.execute(active, cmd({ t: "draw", source: "pile" }));
    g.execute(active, cmd({ t: "swap", slot: 3 }));
    expect(g.discardTop()!.id).toBe(old.id);
    expect(g.player(active).slots[3]!.rank).toBe(5);
    expect(g.turn!.playerId).not.toBe(active);
  });
  it("une carte prise dans la défausse ne peut pas être redéfaussée", () => {
    const { g } = toFirstTurn();
    const active = g.turn!.playerId;
    g.execute(active, cmd({ t: "draw", source: "discard" }));
    expect(() => g.execute(active, cmd({ t: "discard" }))).toThrow(/échangée/);
  });
  it("timeout : action aléatoire valide", () => {
    const { g, clock } = toFirstTurn();
    const active = g.turn!.playerId;
    clock.advance(g.actionMs + 1);
    g.tick();
    expect(g.turn!.playerId !== active || g.pendingEffect !== null).toBe(true);
  });
  it("recycle la défausse en gardant la carte du dessus", () => {
    const { g } = toFirstTurn();
    const top = card(7);
    g.discard = [card(3), card(4), top];
    g.pile = [];
    const drawn = g.drawFromPile();
    expect(drawn).not.toBeNull();
    expect(g.discard).toEqual([top]);
    expect(g.pile).toHaveLength(1);
  });
});

describe("Débarrassage", () => {
  it("paire valide puis tentative concurrente rejetée (premier arrivé)", () => {
    const { g } = toFirstTurn(3);
    const [a, b] = g.players.filter((p) => p.id !== g.turn!.playerId);
    g.discard.push(card(9, "H"));
    g.discardVersion++;
    a!.slots[0] = card(9, "S");
    b!.slots[0] = card(9, "C");
    const v = g.discardVersion;
    g.execute(a!.id, cmd({ t: "pair", slot: 0, discardVersion: v }));
    expect(a!.slots.filter(Boolean)).toHaveLength(3);
    expect(() => g.execute(b!.id, cmd({ t: "pair", slot: 0, discardVersion: v }))).toThrow(/Trop tard/);
    // évaluée contre la nouvelle carte avec la bonne version
    g.execute(b!.id, cmd({ t: "pair", slot: 0, discardVersion: g.discardVersion }));
    expect(b!.slots.filter(Boolean)).toHaveLength(3);
  });
  it("paire invalide : +1 carte de pénalité", () => {
    const { g } = toFirstTurn(2);
    const other = g.players.find((p) => p.id !== g.turn!.playerId)!;
    g.discard.push(card(9, "H"));
    other.slots[0] = card(4, "S");
    g.execute(other.id, cmd({ t: "pair", slot: 0, discardVersion: g.discardVersion }));
    expect(other.slots.filter(Boolean)).toHaveLength(5);
  });
  it("interdit pendant son propre tour", () => {
    const { g } = toFirstTurn();
    const active = g.turn!.playerId;
    expect(() => g.execute(active, cmd({ t: "pair", slot: 0, discardVersion: g.discardVersion }))).toThrow();
  });
});

describe("Effets", () => {
  it("As : la cible pioche 1 carte, Dame : révélation privée", () => {
    const { g } = toFirstTurn(2);
    const active = g.turn!.playerId;
    const other = g.players.find((p) => p.id !== active)!;
    g.pile.push(card(1));
    g.execute(active, cmd({ t: "draw", source: "pile" }));
    g.execute(active, cmd({ t: "discard" }));
    expect(g.pendingEffect?.kind).toBe("ace");
    g.execute(active, cmd({ t: "effect", target: { kind: "player", playerId: other.id } }));
    expect(other.slots.filter(Boolean)).toHaveLength(5);
    expect(g.turn!.playerId).toBe(other.id);

    g.pile.push(card(12));
    g.execute(other.id, cmd({ t: "draw", source: "pile" }));
    g.execute(other.id, cmd({ t: "discard" }));
    g.execute(other.id, cmd({ t: "effect", target: { kind: "slot", ref: { playerId: active, slot: 2 } } }));
    const seen = ViewProjector.project(g, other.id).players.find((p) => p.id === active)!.slots[2]!;
    expect(seen.card).toBeDefined();
    const owner = ViewProjector.project(g, active).players.find((p) => p.id === active)!.slots[2]!;
    expect(owner.card).toBeUndefined();
  });
  it("8 : échange entre deux joueurs différents", () => {
    const { g } = toFirstTurn(2);
    const [p0, p1] = g.players;
    const active = g.turn!.playerId;
    const c0 = p0!.slots[1]!;
    const c1 = p1!.slots[3]!;
    g.pile.push(card(8));
    g.execute(active, cmd({ t: "draw", source: "pile" }));
    g.execute(active, cmd({ t: "discard" }));
    expect(() =>
      g.execute(active, cmd({ t: "effect", target: { kind: "swap", a: { playerId: p0!.id, slot: 0 }, b: { playerId: p0!.id, slot: 1 } } })),
    ).toThrow(/différents/);
    g.execute(active, cmd({ t: "effect", target: { kind: "swap", a: { playerId: p0!.id, slot: 1 }, b: { playerId: p1!.id, slot: 3 } } }));
    expect(p0!.slots[1]).toBe(c1);
    expect(p1!.slots[3]).toBe(c0);
  });
});

describe("Fermeture et fin de partie", () => {
  it("fermeture -> dernier tour des autres -> scores, le plus bas gagne", () => {
    const { g } = toFirstTurn(3);
    const closer = g.turn!.playerId;
    g.execute(closer, cmd({ t: "close" }));
    expect(g.state.phase).toBe("final");
    expect(g.player(closer).closed).toBe(true);
    for (let i = 0; i < 2; i++) {
      const id = g.turn!.playerId;
      expect(id).not.toBe(closer);
      g.pile.push(card(5));
      g.execute(id, cmd({ t: "draw", source: "pile" }));
      g.execute(id, cmd({ t: "discard" }));
    }
    expect(g.state.phase).toBe("over");
    const v = ViewProjector.project(g, closer);
    expect(v.players.every((p) => typeof p.score === "number")).toBe(true);
    expect(v.ranking).toHaveLength(3);
    const contenders = g.players.filter((p) => !(v.closerPenalized && p.id === closer));
    const min = Math.min(...contenders.map((p) => p.score()));
    expect(v.winners.every((w) => g.player(w).score() === min)).toBe(true);
  });
  it("jeu fermé verrouillé : pas de paire, pas ciblable par l'As", () => {
    const { g } = toFirstTurn(2);
    const closer = g.turn!.playerId;
    g.execute(closer, cmd({ t: "close" }));
    expect(() => g.execute(closer, cmd({ t: "pair", slot: 0, discardVersion: g.discardVersion }))).toThrow(/fermé/);
    const other = g.turn!.playerId;
    g.pile.push(card(1));
    g.execute(other, cmd({ t: "draw", source: "pile" }));
    g.execute(other, cmd({ t: "discard" }));
    expect(() => g.execute(other, cmd({ t: "effect", target: { kind: "player", playerId: closer } }))).toThrow(/fermé/);
  });
});

describe("Parseur", () => {
  it("rejette les messages malformés", () => {
    expect(parseCommand("{")).toBeNull();
    expect(parseCommand(JSON.stringify({ t: "swap", slot: -1 }))).toBeNull();
    expect(parseCommand(JSON.stringify({ t: "draw", source: "hand" }))).toBeNull();
    expect(parseCommand(JSON.stringify({ t: "effect", target: { kind: "player", playerId: "<script>" } }))).toBeNull();
  });
});

describe("Effets visuels, révélation de paire ratée, chat", () => {
  it("fx de pioche : la face n'est envoyée qu'au joueur actif", () => {
    const { g } = toFirstTurn(2);
    const active = g.turn!.playerId;
    const other = g.players.find((p) => p.id !== active)!.id;
    const seen: Record<string, unknown[]> = { [active]: [], [other]: [] };
    for (const id of [active, other]) {
      g.subject.attach({
        playerId: id,
        onStateChanged: () => {},
        onEvent: () => {},
        onChat: () => {},
        onFx: (fx) => seen[id]!.push(ViewProjector.projectFx(fx, id)),
      });
    }
    g.execute(active, cmd({ t: "draw", source: "pile" }));
    const mine = JSON.stringify(seen[active]);
    const theirs = JSON.stringify(seen[other]);
    expect(mine).toMatch(/"rank"/);
    expect(theirs).not.toMatch(/"rank"/);
    expect(theirs).toMatch(/"z":"held"/); // l'animation reste visible pour tous
  });

  it("swap : l'emplacement exact est public pour pouvoir suivre la carte", () => {
    const { g } = toFirstTurn(2);
    const active = g.turn!.playerId;
    const other = g.players.find((p) => p.id !== active)!.id;
    const fxs: string[] = [];
    g.subject.attach({ playerId: other, onStateChanged: () => {}, onEvent: () => {}, onChat: () => {}, onFx: (fx) => fxs.push(JSON.stringify(ViewProjector.projectFx(fx, other))) });
    g.execute(active, cmd({ t: "draw", source: "discard" }));
    g.execute(active, cmd({ t: "swap", slot: 2 }));
    expect(fxs.some((f) => f.includes(`"to":{"z":"slot","playerId":"${active}","slot":2}`))).toBe(true);
  });

  it("paire ratée : la carte tentée est visible 2 s puis recachée", () => {
    const { g, clock } = toFirstTurn(2);
    const other = g.players.find((p) => p.id !== g.turn!.playerId)!;
    g.discard.push(card(9, "H"));
    other.slots[1] = card(4, "S");
    g.execute(other.id, cmd({ t: "pair", slot: 1, discardVersion: g.discardVersion }));
    const view = () => ViewProjector.project(g, other.id).players.find((p) => p.id === other.id)!.slots[1]!;
    expect(view().card).toEqual({ rank: 4, suit: "S" });
    clock.advance(2001);
    g.tick();
    expect(view().card).toBeUndefined();
  });

  it("chat : texte assaini, historique, anti-spam", () => {
    const { g, ids, clock } = setup(2);
    g.execute(ids[0]!, cmd({ t: "chat", text: "  salut\u0007 tout   le monde " }));
    expect(g.chatHistory[0]!.text).toBe("salut tout le monde");
    expect(() => g.execute(ids[0]!, cmd({ t: "chat", text: "spam" }))).toThrow();
    clock.advance(500);
    g.execute(ids[0]!, cmd({ t: "chat", text: "ok" }));
    expect(g.chatHistory).toHaveLength(2);
    expect(() => g.execute(ids[1]!, cmd({ t: "chat", text: "   " }))).toThrow(/vide/);
  });
});

describe("Règle du fermeur (> 5 points = perdu d'office)", () => {
  /** Donne au joueur exactement les cartes indiquées. */
  const hand = (g: Game, id: string, ranks: Card["rank"][]) => {
    g.player(id).slots = ranks.map((r) => card(r, "S"));
  };

  /** Le joueur actif ferme, chaque autre joueur pioche puis défausse, et la partie se termine. */
  function closeAndFinish(g: Game) {
    const closer = g.turn!.playerId;
    g.execute(closer, cmd({ t: "close" }));
    while (g.state.phase === "final") {
      const id = g.turn!.playerId;
      g.pile.push(card(5, "H"));
      g.execute(id, cmd({ t: "draw", source: "pile" }));
      g.execute(id, cmd({ t: "discard" }));
    }
    return closer;
  }

  it("le fermeur avec 6 points finit dernier même avec le plus petit score", () => {
    const { g } = toFirstTurn(3);
    const closer = g.turn!.playerId;
    const [o1, o2] = g.players.filter((p) => p.id !== closer);
    hand(g, closer, [3, 3]); // 6 pts
    hand(g, o1!.id, [10, 9]); // 19 pts
    hand(g, o2!.id, [7, 4]); // 11 pts
    closeAndFinish(g);
    expect(g.state.phase).toBe("over");
    expect(g.closerPenalized).toBe(true);
    expect(g.ranking).toEqual([o2!.id, o1!.id, closer]);
    expect(g.winners).toEqual([o2!.id]);
  });

  it("le fermeur avec exactement 5 points n'est pas pénalisé", () => {
    const { g } = toFirstTurn(2);
    const closer = g.turn!.playerId;
    const other = g.players.find((p) => p.id !== closer)!;
    hand(g, closer, [4, 1]); // 5 pts
    hand(g, other.id, [10, 10]);
    closeAndFinish(g);
    expect(g.closerPenalized).toBe(false);
    expect(g.winners).toEqual([closer]);
    expect(g.ranking[0]).toBe(closer);
  });

  it("le roi rouge compte 0 pour le seuil", () => {
    const { g } = toFirstTurn(2);
    const closer = g.turn!.playerId;
    const other = g.players.find((p) => p.id !== closer)!;
    g.player(closer).slots = [card(13, "H"), card(5, "S")]; // 0 + 5 = 5
    hand(g, other.id, [2]);
    const r = computeResult(g.players, closer);
    expect(r.closerPenalized).toBe(false);
    expect(r.winners).toEqual([other.id]); // 2 < 5 : l'autre gagne normalement
  });

  it("égalité entre adversaires quand le fermeur est pénalisé", () => {
    const { g } = toFirstTurn(3);
    const closer = g.turn!.playerId;
    const [o1, o2] = g.players.filter((p) => p.id !== closer);
    hand(g, closer, [13]); // roi noir : 13 pts
    hand(g, o1!.id, [8]);
    hand(g, o2!.id, [8]);
    const r = computeResult(g.players, closer);
    expect(r.winners.sort()).toEqual([o1!.id, o2!.id].sort());
    expect(r.ranking.at(-1)).toBe(closer);
  });
});

describe("Fin de partie sur une carte à effet", () => {
  /** Partie à 2 : J0 ferme, J1 joue le dernier tour avec la carte `rank` sur la pioche. */
  function lastTurnWith(rank: Card["rank"]) {
    const { g, ids, clock } = toFirstTurn(2);
    const errors: unknown[] = [];
    for (const id of ids)
      g.subject.attach({
        playerId: id,
        onStateChanged: (gg) => { try { JSON.stringify(ViewProjector.project(gg, id)); } catch (e) { errors.push(e); } },
        onFx: (fx) => { try { JSON.stringify(ViewProjector.projectFx(fx, id)); } catch (e) { errors.push(e); } },
        onEvent: () => {},
        onChat: () => {},
      });
    const closer = g.turn!.playerId;
    g.execute(closer, cmd({ t: "close" }));
    const last = g.turn!.playerId;
    g.pile.push({ id: `test-${rank}`, rank, suit: "S" });
    g.execute(last, cmd({ t: "draw", source: "pile" }));
    g.execute(last, cmd({ t: "discard" }));
    return { g, closer, last, clock, errors };
  }

  for (const rank of [1, 2, 8, 12] as const) {
    it(`effet ${rank} résolu : la partie se termine avec un classement`, () => {
      const { g, closer, last, errors } = lastTurnWith(rank);
      if (g.pendingEffect) {
        const target =
          rank === 8 ? { kind: "swap", a: { playerId: last, slot: 0 }, b: { playerId: last, slot: 1 } }
          : rank === 12 ? { kind: "slot", ref: { playerId: closer, slot: 0 } }
          : { kind: "player", playerId: last };
        g.execute(last, cmd({ t: "effect", target }));
        if (g.pendingEffect) g.execute(last, cmd({ t: "skipEffect" }));
      }
      expect(g.state.phase).toBe("over");
      expect(ViewProjector.project(g, last).ranking).toHaveLength(2);
      expect(errors).toEqual([]);
    });
    it(`effet ${rank} expiré : la partie se termine aussi`, () => {
      const { g, clock, errors } = lastTurnWith(rank);
      clock.advance(g.actionMs + 10);
      g.tick();
      expect(g.state.phase).toBe("over");
      expect(errors).toEqual([]);
    });
  }
});
