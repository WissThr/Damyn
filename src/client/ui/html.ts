import { isRed, rankLabel, suitSymbol, type CardFace } from "../../shared/cards";
import { themeKeyOf } from "../cardTheme";

/** Échappement systématique de tout texte venant du réseau (pseudos, journaux). */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export function cardFace(card: CardFace, extra = ""): string {
  const color = isRed(card.suit) ? "red" : "black";
  const r = rankLabel(card.rank);
  const s = suitSymbol(card.suit);
  // `k-…` ne sert qu'aux cartes personnalisées : la carte est déjà visible, ce n'est pas une fuite.
  return `<div class="card face ${color} k-${themeKeyOf(card)} ${extra}"><span class="corner tl">${r}<br>${s}</span><span class="pip">${s}</span><span class="corner br">${r}<br>${s}</span></div>`;
}

/** Une carte face cachée ne porte AUCUNE information dans le DOM. */
export function cardBack(extra = ""): string {
  return `<div class="card back ${extra}"></div>`;
}

export function card(c: CardFace | undefined, extra = ""): string {
  return c ? cardFace(c, extra) : cardBack(extra);
}
