/**
 * Panneau latéral persistant (journal + chat). Construit une seule fois avec l'API DOM
 * (textContent uniquement) pour ne pas perdre la saisie lors des rendus du plateau.
 */
import type { ChatMessage, EventTone } from "../../shared/protocol";
import { CHAT_MAX_LENGTH } from "../../shared/protocol";

export class SidePanel {
  readonly el: HTMLElement;
  private readonly journal: HTMLElement;
  private readonly msgs: HTMLElement;
  private readonly input: HTMLInputElement;

  constructor(send: (text: string) => void) {
    this.el = document.createElement("aside");
    this.el.id = "side";
    this.el.hidden = true;
    this.el.setAttribute("aria-label", "Journal et chat");
    this.el.innerHTML = `
      <div class="side-head"><span>Journal &amp; chat</span><button type="button" class="ghost small side-close" data-action="toggle-chat" aria-label="Fermer">✕</button></div>
      <h4>Journal</h4>
      <div class="journal" aria-live="polite"></div>
      <h4>Chat</h4>
      <div class="chat-msgs"></div>
      <form class="chat-form" autocomplete="off">
        <input class="chat-input" maxlength="${CHAT_MAX_LENGTH}" placeholder="Écrire un message…" aria-label="Message">
        <button type="submit" aria-label="Envoyer">➤</button>
      </form>`;
    this.journal = this.el.querySelector(".journal") as HTMLElement;
    this.msgs = this.el.querySelector(".chat-msgs") as HTMLElement;
    this.input = this.el.querySelector(".chat-input") as HTMLInputElement;
    (this.el.querySelector(".chat-form") as HTMLFormElement).addEventListener("submit", (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (!text) return;
      send(text);
      this.input.value = "";
    });
  }

  show(visible: boolean): void {
    this.el.hidden = !visible;
  }

  /** Mobile : le panneau devient un tiroir qui s'ouvre par-dessus le plateau. */
  setOpen(open: boolean): void {
    this.el.classList.toggle("open", open);
    if (open) {
      for (const box of [this.journal, this.msgs]) box.scrollTop = box.scrollHeight;
    }
  }

  clear(): void {
    this.journal.replaceChildren();
    this.msgs.replaceChildren();
  }

  addLog(text: string, tone: EventTone): void {
    const p = document.createElement("p");
    p.className = tone;
    p.textContent = text;
    append(this.journal, p, 80);
  }

  addChat(m: ChatMessage, mine: boolean): void {
    const p = document.createElement("p");
    p.className = mine ? "mine" : "";
    const who = document.createElement("b");
    who.textContent = `${m.name} `;
    who.style.color = `hsl(${hue(m.from)} 75% 72%)`;
    const time = document.createElement("time");
    time.textContent = new Date(m.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    const txt = document.createElement("span");
    txt.textContent = m.text;
    p.append(who, txt, time);
    append(this.msgs, p, 100);
  }
}

function append(box: HTMLElement, node: HTMLElement, max: number): void {
  const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.append(node);
  while (box.childElementCount > max) box.firstElementChild?.remove();
  if (stick) box.scrollTop = box.scrollHeight;
}

function hue(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
