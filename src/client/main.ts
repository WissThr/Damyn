import "./styles.css";
import { EFFECT_LABELS, cardLabel } from "../shared/cards";
import {
  CLOSER_MAX_SCORE,
  MAX_NAME_LENGTH,
  MEMORIZE_COUNT,
  ROOM_CODE_REGEX,
  SETTINGS_LIMITS,
  type ClientMessage,
  type GameView,
  type PlayerView,
  type ServerMessage,
  type SlotRef,
} from "../shared/protocol";
import { installAntiInspect } from "./antiInspect";
import { AudioEngine } from "./audio";
import { CardTheme, THEME_SLOTS, type ThemeKey } from "./cardTheme";
import { FxPlayer, locKey } from "./fx";
import { GameConnection } from "./net";
import { card, cardBack, cardFace, esc } from "./ui/html";
import { RULES_HTML } from "./ui/rules";
import { SidePanel } from "./ui/side";

const NAME_KEY = "damyn.name"; // seul le pseudo est mémorisé localement

/**
 * Contrôleur client. Il ne détient que la vue filtrée envoyée par le serveur :
 * toute la logique de jeu et la validation vivent côté serveur.
 */
class App {
  private conn: GameConnection | null = null;
  private view: GameView | null = null;
  private readonly audio = new AudioEngine();
  private readonly screen: HTMLElement;
  private readonly side: SidePanel;
  private readonly fx: FxPlayer;
  /** Emplacements dont la face était déjà visible au rendu précédent (pour n'animer que les nouveaux retournements). */
  private prevFaces = new Set<string>();
  private lastTickSecond = -1;
  /** Mobile : journal/chat repliés dans un tiroir. */
  private readonly mobile = window.matchMedia("(max-width: 820px), (max-height: 500px)");
  private chatOpen = false;
  private unread = 0;
  private name = localStorage.getItem(NAME_KEY) ?? "";
  private codeInput = new URLSearchParams(location.search).get("code")?.toUpperCase().slice(0, 4) ?? "";
  private error = "";
  private online = false;
  private showRules = false;
  /** Fenêtre de personnalisation des cartes ouverte. */
  private showCards = false;
  private readonly theme = new CardTheme();
  /** Sélecteur de fichier unique, hors de l'écran re-rendu (sinon il serait détruit pendant le choix). */
  private readonly cardInput = document.createElement("input");
  /** Fenêtre de confirmation de fermeture ouverte. */
  private confirmClose = false;
  private memoSel: number[] = [];
  private pairMode = false;
  private eightSel: SlotRef[] = [];
  private clockOffset = 0;
  private createAttempts = 0;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly root: HTMLElement) {
    this.screen = document.createElement("div");
    this.screen.id = "screen";
    this.side = new SidePanel((text) => this.send({ t: "chat", text }));
    const layer = document.createElement("div");
    layer.id = "fx-layer";
    const ctl = document.createElement("div");
    ctl.id = "audio-ctl";
    root.append(this.screen, this.side.el, layer, ctl);
    this.fx = new FxPlayer(layer, this.audio, () => this.view?.you ?? null);
    this.renderAudioControls();
    root.addEventListener("click", (e) => this.onClick(e));
    root.addEventListener("input", (e) => this.onInput(e));
    root.addEventListener("change", (e) => this.onChange(e));
    root.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.target as HTMLElement).id === "code") this.join();
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.confirmClose) {
        this.confirmClose = false;
        this.render();
      } else if (e.key === "Escape" && this.showCards) {
        this.showCards = false;
        this.render();
      }
    });
    this.cardInput.type = "file";
    this.cardInput.accept = "image/png,image/jpeg,image/webp,image/gif";
    this.cardInput.hidden = true;
    this.cardInput.addEventListener("change", () => void this.onCardFiles());
    document.body.appendChild(this.cardInput);
    this.theme.onChange(() => this.render());
    void this.theme.load();
    setInterval(() => this.updateTimer(), 200);
    this.render();
  }

  /* ------------------------- cartes personnalisées ------------------------- */

  private pickCardImage(key: ThemeKey | null): void {
    this.cardInput.dataset.key = key ?? "";
    this.cardInput.multiple = key === null;
    this.cardInput.value = "";
    this.cardInput.click();
  }

  private async onCardFiles(): Promise<void> {
    const files = [...(this.cardInput.files ?? [])];
    const key = this.cardInput.dataset.key as ThemeKey | "";
    this.cardInput.value = "";
    if (files.length === 0) return;
    try {
      if (key) {
        await this.theme.set(key, files[0]!);
        this.toast("Carte mise à jour !");
        return;
      }
      const r = await this.theme.importMany(files);
      const parts = [`${r.done} image${r.done > 1 ? "s" : ""} importée${r.done > 1 ? "s" : ""}`];
      if (r.unknown.length) parts.push(`nom non reconnu : ${r.unknown.join(", ")}`);
      if (r.failed.length) parts.push(`illisible : ${r.failed.join(", ")}`);
      this.toast(parts.join(" — "));
    } catch (err) {
      this.toast(err instanceof Error ? err.message : "Image impossible à importer.");
    }
  }

  private renderCardsModal(): string {
    const tiles = THEME_SLOTS.map((slot) => {
      const preview = slot.sample ? cardFace(slot.sample) : cardBack();
      const has = this.theme.has(slot.key);
      return `<div class="theme-tile ${has ? "custom" : ""}">
  <button type="button" class="theme-pick" data-action="card-pick" data-key="${slot.key}" aria-label="Changer l'image : ${esc(slot.label)}">${preview}</button>
  <span class="theme-name">${esc(slot.label)}</span>
  ${has ? `<button type="button" class="ghost small theme-remove" data-action="card-remove" data-key="${slot.key}" aria-label="Retirer l'image : ${esc(slot.label)}">✕</button>` : ""}
</div>`;
    }).join("");
    return `<div class="modal" data-action="cards"><div class="modal-body cards-modal" role="dialog" aria-modal="true" aria-labelledby="cards-title">
  <h2 id="cards-title">🎨 Personnaliser les cartes</h2>
  <p class="hint">Touchez une carte pour choisir son image (PNG, JPG ou WebP, idéalement au format 5:7, par ex. 500×700). Les valeurs restent écrites dans les coins. Les images restent <b>sur cet appareil</b> : les autres joueurs voient leurs propres cartes.</p>
  <div class="theme-grid">${tiles}</div>
  <p class="hint">Import groupé : sélectionnez plusieurs fichiers nommés <code>dos</code>, <code>face</code>, <code>as</code>, <code>2</code>…<code>10</code>, <code>valet</code>, <code>dame</code>, <code>roi-noir</code>, <code>roi-rouge</code> (ou <code>roi</code> pour les deux).</p>
  <div class="confirm-actions">
    <button type="button" data-action="card-import">📂 Importer plusieurs fichiers</button>
    ${this.theme.count ? `<button type="button" class="ghost" data-action="card-reset">Tout réinitialiser</button>` : ""}
    <button type="button" class="primary" data-action="cards">Terminé</button>
  </div>
</div></div>`;
  }

  /* ------------------------------ réseau ------------------------------ */

  private connect(code: string, create: boolean): void {
    const name = this.name.trim();
    if (!name) return this.fail("Choisissez un pseudo.");
    localStorage.setItem(NAME_KEY, name);
    this.conn?.stop();
    this.error = "";
    this.conn = new GameConnection(code, name, create, {
      onMessage: (m) => this.onServer(m, create),
      onStatus: (s) => {
        this.online = s === "open";
        this.render();
      },
    });
    history.replaceState(null, "", `?code=${code}`);
  }

  private onServer(m: ServerMessage, create: boolean): void {
    switch (m.t) {
      case "state": {
        const prev = this.view;
        this.view = m.view;
        this.clockOffset = m.view.serverNow - Date.now();
        if (prev?.pendingEffect?.kind !== m.view.pendingEffect?.kind) this.eightSel = [];
        if (prev?.discardVersion !== m.view.discardVersion || m.view.activePlayerId === m.view.you) this.pairMode = false;
        if (m.view.phase !== "memorize") this.memoSel = [];
        this.createAttempts = 0;
        break;
      }
      case "event":
        this.side.addLog(m.text, m.tone);
        return;
      case "fx":
        this.fx.enqueue(m.fx); // positions de départ mémorisées AVANT le rendu du nouvel état
        return;
      case "chat": {
        const mine = m.message.from === this.view?.you;
        this.side.addChat(m.message, mine);
        if (!mine && !m.history) {
          this.audio.play("chat");
          if (this.mobile.matches && !this.chatOpen) {
            this.unread++;
            this.renderAudioControls();
          }
        }
        return;
      }
      case "rejected":
        this.audio.play("error");
        this.toast(m.reason);
        return;
      case "fatal":
        this.conn = null;
        this.view = null;
        if (create && this.createAttempts < 3 && /déjà utilisé/.test(m.reason)) {
          this.createAttempts++;
          this.connect(randomCode(), true);
          return;
        }
        history.replaceState(null, "", location.pathname);
        this.error = m.reason;
        break;
    }
    this.render();
  }

  private send(msg: ClientMessage): void {
    this.conn?.send(msg);
  }

  private join(): void {
    const code = this.codeInput.trim().toUpperCase();
    if (!ROOM_CODE_REGEX.test(code)) return this.fail("Le code doit faire 4 lettres.");
    this.connect(code, false);
  }

  private leave(): void {
    this.conn?.stop();
    this.conn = null;
    this.view = null;
    this.side.clear();
    this.fx.clear();
    this.prevFaces.clear();
    history.replaceState(null, "", location.pathname);
    this.render();
  }

  /* ------------------------------ événements ------------------------------ */

  private onInput(e: Event): void {
    const el = e.target as HTMLInputElement;
    if (el.id === "name") this.name = el.value.slice(0, MAX_NAME_LENGTH);
    if (el.id === "code") {
      el.value = el.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
      this.codeInput = el.value;
    }
  }

  private onChange(e: Event): void {
    const el = e.target as HTMLInputElement;
    if ((el.id === "visibleTps" || el.id === "actionTps") && this.view) {
      const get = (id: string): number => Number((document.getElementById(id) as HTMLInputElement | null)?.value);
      this.send({ t: "settings", settings: { visibleTps: get("visibleTps"), actionTps: get("actionTps") } });
    }
  }

  private onClick(e: Event): void {
    // Mobile : toucher en dehors du tiroir de chat le referme.
    const target = e.target as HTMLElement;
    if (this.chatOpen && !target.closest("#side") && !target.closest("#audio-ctl")) {
      this.setChatOpen(false);
      return;
    }
    const el = target.closest<HTMLElement>("[data-action]");
    if (!el || el.hasAttribute("disabled")) return;
    const v = this.view;
    const a = el.dataset.action;
    switch (a) {
      case "rules":
        if (el.classList.contains("modal") && (e.target as HTMLElement).closest(".modal-body")) return;
        this.showRules = !this.showRules;
        return this.render();
      case "cards":
        if (el.classList.contains("modal") && target.closest(".modal-body")) return;
        this.showCards = !this.showCards;
        return this.render();
      case "card-pick":
        return this.pickCardImage((el.dataset.key as ThemeKey | undefined) ?? null);
      case "card-import":
        return this.pickCardImage(null);
      case "card-remove": {
        const key = el.dataset.key as ThemeKey | undefined;
        if (key) void this.theme.remove(key);
        return;
      }
      case "card-reset":
        void this.theme.clear().then(() => this.toast("Cartes d'origine rétablies."));
        return;
      case "create":
        this.createAttempts = 0;
        return this.connect(randomCode(), true);
      case "join":
        return this.join();
      case "leave":
        return this.leave();
      case "copy": {
        const url = `${location.origin}${location.pathname}?code=${v?.roomCode ?? ""}`;
        // Mobile : feuille de partage native (WhatsApp, SMS…) ; sinon copie dans le presse-papiers.
        if (navigator.share && this.mobile.matches) {
          void navigator.share({ title: "Damyn", text: `Rejoins ma partie de Damyn (code ${v?.roomCode ?? ""})`, url }).catch(() => undefined);
          return;
        }
        void navigator.clipboard?.writeText(url).then(
          () => this.toast("Lien copié !"),
          () => this.toast(`Code : ${v?.roomCode ?? ""}`),
        );
        if (!navigator.clipboard) this.toast(`Code : ${v?.roomCode ?? ""}`);
        return;
      }
      case "toggle-chat":
        this.setChatOpen(!this.chatOpen);
        return;
      case "start":
        return this.send({ t: "start" });
      case "restart":
        return this.send({ t: "restart" });
      case "draw-pile":
        return this.send({ t: "draw", source: "pile" });
      case "draw-discard":
        return this.send({ t: "draw", source: "discard" });
      case "discard":
        return this.send({ t: "discard" });
      case "close":
        this.audio.play("click");
        this.confirmClose = true;
        return this.render();
      case "close-confirm":
        this.confirmClose = false;
        this.send({ t: "close" });
        return this.render();
      case "close-cancel":
        // Un clic dans la fenêtre elle-même (hors boutons) ne la ferme pas.
        if (el.classList.contains("modal") && (e.target as HTMLElement).closest(".modal-body")) return;
        this.confirmClose = false;
        return this.render();
      case "toggle-music":
        this.audio.toggleMusic();
        return this.renderAudioControls();
      case "toggle-sfx":
        this.audio.toggleSfx();
        return this.renderAudioControls();
      case "pair-mode":
        this.audio.play("click");
        this.pairMode = !this.pairMode;
        return this.render();
      case "skip-effect":
        return this.send({ t: "skipEffect" });
      case "target-player":
        if (el.dataset.player) this.send({ t: "effect", target: { kind: "player", playerId: el.dataset.player } });
        return;
      case "slot":
        if (v && el.dataset.player && el.dataset.slot) this.onSlot(v, { playerId: el.dataset.player, slot: Number(el.dataset.slot) });
        return;
    }
  }

  private onSlot(v: GameView, ref: SlotRef): void {
    const mine = ref.playerId === v.you;
    const pe = v.pendingEffect;
    if (pe && pe.ownerId === v.you) {
      if (pe.kind === "queen") return this.send({ t: "effect", target: { kind: "slot", ref } });
      if (pe.kind === "eight") {
        const first = this.eightSel[0];
        if (first && first.playerId === ref.playerId && first.slot === ref.slot) this.eightSel = [];
        else if (first && first.playerId !== ref.playerId) {
          this.send({ t: "effect", target: { kind: "swap", a: first, b: ref } });
          this.eightSel = [];
        } else this.eightSel = [ref];
        return this.render();
      }
      return;
    }
    if (!mine) return;
    if (v.phase === "memorize") {
      this.memoSel = this.memoSel.includes(ref.slot)
        ? this.memoSel.filter((s) => s !== ref.slot)
        : [...this.memoSel, ref.slot].slice(-MEMORIZE_COUNT);
      if (this.memoSel.length === MEMORIZE_COUNT) {
        this.send({ t: "memorize", slots: [this.memoSel[0] as number, this.memoSel[1] as number] });
      }
      return this.render();
    }
    if (this.pairMode) {
      this.pairMode = false;
      this.send({ t: "pair", slot: ref.slot, discardVersion: v.discardVersion });
      return this.render();
    }
    if (v.activePlayerId === v.you && v.turnStep === "holding") this.send({ t: "swap", slot: ref.slot });
  }

  private fail(msg: string): void {
    this.error = msg;
    this.render();
  }

  private toast(msg: string): void {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg; // textContent : jamais d'injection HTML
    t.classList.add("show");
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
  }

  private updateTimer(): void {
    const el = document.getElementById("timer");
    const d = this.view?.deadline;
    if (!el) return;
    if (!d) {
      el.textContent = "";
      return;
    }
    const left = Math.max(0, Math.ceil((d - (Date.now() + this.clockOffset)) / 1000));
    el.textContent = `⏱ ${left}s`;
    el.classList.toggle("urgent", left <= 5);
    const v = this.view;
    const concerned =
      !!v &&
      (v.pendingEffect ? v.pendingEffect.ownerId === v.you : v.activePlayerId === v.you) &&
      (v.phase === "turn" || v.phase === "final");
    if (concerned && left <= 5 && left > 0 && left !== this.lastTickSecond) this.audio.play("tick");
    this.lastTickSecond = left;
  }

  /* ------------------------------ rendu ------------------------------ */

  /** Classement final ; reconstruit par score si le serveur (ancienne version) ne l'envoie pas. */
  private rankingOf(v: GameView): string[] {
    if (Array.isArray(v.ranking) && v.ranking.length > 0) return v.ranking;
    return [...v.players].sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).map((p) => p.id);
  }

  private render(): void {
    try {
      this.renderUnsafe();
    } catch (err) {
      // Une erreur d'affichage ne doit jamais figer la partie : on la signale et on garde l'écran précédent.
      console.error("[damyn] render", err);
      this.toast("Erreur d'affichage — rechargez la page si le problème persiste.");
    }
  }

  private renderUnsafe(): void {
    const v = this.view;
    let html: string;
    if (!this.conn) html = this.renderHome();
    else if (!v) html = `<main class="center"><p class="muted">Connexion…</p></main>`;
    else if (v.phase === "lobby") html = this.renderLobby(v);
    else html = this.renderBoard(v);
    if (this.showRules) {
      html += `<div class="modal" data-action="rules"><div class="modal-body">${RULES_HTML}<button class="primary" data-action="rules">Compris !</button></div></div>`;
    }
    // La fenêtre se referme d'elle-même si la fermeture n'est plus possible (timeout, déconnexion…).
    if (this.confirmClose && !(v && this.canClose(v))) this.confirmClose = false;
    if (this.confirmClose) html += this.renderCloseConfirm();
    if (this.showCards) html += this.renderCardsModal();
    this.nextFaces = new Set();
    this.screen.innerHTML = html;
    this.prevFaces = this.nextFaces;
    this.side.show(!!this.conn && !!v);
    if (!this.conn || !v) this.setChatOpen(false, false);
    this.root.classList.toggle("in-room", !!this.conn && !!v);
    this.updateTimer();
    this.fx.kick(); // le nouvel état est en place : on peut animer vers les destinations
    if (this.confirmClose) this.screen.querySelector<HTMLElement>(".confirm-cancel")?.focus();
  }

  private canClose(v: GameView): boolean {
    return v.phase === "turn" && v.activePlayerId === v.you && v.turnStep === "choose" && !v.pendingEffect;
  }

  private renderCloseConfirm(): string {
    return `
<div class="modal" data-action="close-cancel" role="dialog" aria-modal="true" aria-labelledby="close-title">
  <div class="modal-body game-confirm">
    <div class="confirm-icon">🔒</div>
    <h2 id="close-title">Annoncer la fermeture ?</h2>
    <ul class="confirm-points">
      <li>Votre tour se termine et <b>votre jeu est verrouillé</b> : plus d'échange, de paire ni d'effet sur vos cartes.</li>
      <li>Chaque autre joueur joue <b>un dernier tour</b>, puis les scores sont révélés.</li>
    </ul>
    <p class="confirm-warning">⚠️ Si vous avez <b>plus de ${CLOSER_MAX_SCORE} points</b> à la fin, vous perdez d'office et finissez <b>dernier</b>.</p>
    <div class="confirm-actions">
      <button class="ghost confirm-cancel" data-action="close-cancel">Continuer à jouer</button>
      <button class="danger" data-action="close-confirm">🔒 Fermer mon jeu</button>
    </div>
  </div>
</div>`;
  }

  private nextFaces = new Set<string>();

  private setChatOpen(open: boolean, rerender = true): void {
    if (this.chatOpen === open) return;
    this.chatOpen = open;
    if (open) this.unread = 0;
    this.side.setOpen(open);
    this.root.classList.toggle("chat-open", open);
    if (rerender) this.renderAudioControls();
  }

  private renderAudioControls(): void {
    const ctl = this.root.querySelector("#audio-ctl");
    if (!ctl) return;
    const badge = this.unread > 0 ? `<span class="unread">${Math.min(this.unread, 99)}</span>` : "";
    ctl.innerHTML = `
      <button class="ghost small dock-chat ${this.chatOpen ? "on" : ""}" data-action="toggle-chat" aria-label="Journal et chat">💬<span class="lbl"> Chat</span>${badge}</button>
      <button class="ghost small ${this.audio.musicOn ? "on" : "off"}" data-action="toggle-music" title="Musique d'ambiance" aria-label="Musique d'ambiance">${this.audio.musicOn ? "🎵" : "🎵̸"}<span class="lbl"> Musique</span></button>
      <button class="ghost small ${this.audio.sfxOn ? "on" : "off"}" data-action="toggle-sfx" title="Bruitages" aria-label="Bruitages">${this.audio.sfxOn ? "🔊" : "🔇"}<span class="lbl"> Sons</span></button>`;
  }

  private renderHome(): string {
    return `
<main class="home">
  <div class="hero">
    <div class="hero-cards">${cardBack("tilt-l")}${card({ rank: 13, suit: "H" }, "tilt-c")}${cardBack("tilt-r")}</div>
    <h1 class="logo">Damyn</h1>
    <p class="tagline">Mémorisez, échangez, débarrassez-vous… et finissez avec le plus petit score.</p>
  </div>
  <div class="panel">
    <label class="field">Pseudo<input id="name" maxlength="${MAX_NAME_LENGTH}" autocomplete="nickname" value="${esc(this.name)}" placeholder="Votre pseudo"></label>
    <button class="primary big" data-action="create">Créer une partie</button>
    <div class="sep"><span>ou</span></div>
    <div class="join">
      <input id="code" maxlength="4" placeholder="CODE" autocomplete="off" spellcheck="false" value="${esc(this.codeInput)}">
      <button data-action="join">Rejoindre</button>
    </div>
    ${this.error ? `<p class="error">${esc(this.error)}</p>` : ""}
    <div class="row-buttons"><button class="ghost" data-action="rules">📖 Règles du jeu</button><button class="ghost" data-action="cards">🎨 Mes cartes</button></div>
  </div>
</main>`;
  }

  private renderLobby(v: GameView): string {
    const host = v.hostId === v.you;
    const players = v.players
      .map((p) => `<li>${p.id === v.hostId ? "👑 " : ""}${esc(p.name)}${p.id === v.you ? ' <span class="muted">(vous)</span>' : ""}</li>`)
      .join("");
    const L = SETTINGS_LIMITS;
    const dis = host ? "" : "disabled";
    return `
<main class="lobby">
  <div class="panel">
    <p class="muted">Code de la partie</p>
    <div class="room-code">${esc(v.roomCode)}</div>
    <button class="ghost" data-action="copy">🔗 Copier le lien d'invitation</button>
    <h3>Joueurs (${v.players.length})</h3>
    <ul class="players">${players}</ul>
    <h3>Paramètres ${host ? "" : '<span class="muted">(choisis par l\'hôte)</span>'}</h3>
    <label class="field row">Mémorisation (visibleTps, s)
      <input id="visibleTps" type="number" min="${L.visibleTps.min}" max="${L.visibleTps.max}" value="${v.settings.visibleTps}" ${dis}></label>
    <label class="field row">Délai d'action (actionTps, s)
      <input id="actionTps" type="number" min="${L.actionTps.min}" max="${L.actionTps.max}" value="${v.settings.actionTps}" ${dis}></label>
    ${
      host
        ? `<button class="primary big" data-action="start" ${v.players.length < 2 ? "disabled" : ""}>Lancer la partie</button>
           ${v.players.length < 2 ? '<p class="muted">En attente d\'au moins 2 joueurs…</p>' : ""}`
        : `<p class="muted">En attente du lancement par l'hôte…</p>`
    }
    <div class="row-buttons"><button class="ghost" data-action="rules">📖 Règles</button><button class="ghost" data-action="cards">🎨 Cartes</button><button class="ghost" data-action="leave">Quitter</button></div>
  </div>
</main>`;
  }

  private slotClickable(v: GameView, p: PlayerView, i: number): boolean {
    const s = p.slots[i];
    if (!s || s.empty) return false;
    const pe = v.pendingEffect;
    if (pe) {
      if (pe.ownerId !== v.you) return false;
      if (pe.kind === "queen") return true;
      if (pe.kind === "eight") return !p.closed;
      return false;
    }
    if (p.id !== v.you) return false;
    if (v.phase === "memorize") return !p.memorizeChosen;
    if (this.pairMode) return true;
    return v.activePlayerId === v.you && v.turnStep === "holding";
  }

  private renderGrid(v: GameView, p: PlayerView, big: boolean): string {
    const slots = p.slots
      .map((s, i) => {
        if (s.empty) return `<div class="slot empty" data-loc="${esc(locKey({ z: "slot", playerId: p.id, slot: i }))}"></div>`;
        const clickable = this.slotClickable(v, p, i);
        const selected =
          (p.id === v.you && v.phase === "memorize" && this.memoSel.includes(i)) ||
          this.eightSel.some((r) => r.playerId === p.id && r.slot === i);
        const key = locKey({ z: "slot", playerId: p.id, slot: i });
        if (s.card) this.nextFaces.add(key);
        const flipIn = s.card && !this.prevFaces.has(key) ? "flip-in" : "";
        const cls = ["slot", clickable ? "clickable" : "", selected ? "selected" : "", s.peek ? "peek" : "", this.hiddenCls(key)].join(" ");
        const inner = card(s.card, flipIn);
        const loc = `data-loc="${esc(key)}"`;
        return clickable
          ? `<button class="${cls}" ${loc} data-action="slot" data-player="${esc(p.id)}" data-slot="${i}" aria-label="Carte ${i + 1}">${inner}<span class="idx">${i + 1}</span></button>`
          : `<div class="${cls}" ${loc}>${inner}<span class="idx">${i + 1}</span></div>`;
      })
      .join("");
    return `<div class="grid ${big ? "big" : "small"}">${slots}</div>`;
  }

  private hiddenCls(key: string): string {
    return this.fx.isHidden(key) ? "anim-hidden" : "";
  }

  private playerBadges(v: GameView, p: PlayerView): string {
    const b: string[] = [];
    if (p.id === v.activePlayerId) b.push('<span class="badge active">à son tour</span>');
    if (p.closed) b.push('<span class="badge closed">🔒 fermé</span>');
    if (!p.connected) b.push('<span class="badge off">déconnecté</span>');
    if (p.id === v.hostId) b.push('<span class="badge">👑</span>');
    if (v.phase === "memorize") b.push(`<span class="badge">${p.memorizeDone ? "prêt" : p.memorizeChosen ? "mémorise…" : "choisit…"}</span>`);
    if (p.score !== undefined) b.push(`<span class="badge score ${v.winners.includes(p.id) ? "win" : ""}">${p.score} pts</span>`);
    return b.join("");
  }

  private targetButton(v: GameView, p: PlayerView): string {
    const pe = v.pendingEffect;
    if (!pe || pe.ownerId !== v.you || (pe.kind !== "ace" && pe.kind !== "two") || p.closed) return "";
    return `<button class="target" data-action="target-player" data-player="${esc(p.id)}">🎯 Cibler</button>`;
  }

  private statusText(v: GameView, me: PlayerView): string {
    const name = (id: string | null): string => esc(v.players.find((p) => p.id === id)?.name ?? "?");
    const pe = v.pendingEffect;
    if (v.phase === "memorize") {
      if (!me.memorizeChosen) return `Choisissez <b>${MEMORIZE_COUNT} cartes</b> à mémoriser.`;
      if (!me.memorizeDone) return "Mémorisez bien vos cartes !";
      return "En attente des autres joueurs…";
    }
    if (v.phase === "over") return "Partie terminée !";
    const prefix = v.phase === "final" ? `<b>Dernier tour</b> (fermeture de ${name(v.closerId)}) · ` : "";
    if (pe) {
      if (pe.ownerId !== v.you) return `${prefix}${name(pe.ownerId)} résout l'effet <b>${EFFECT_LABELS[pe.kind]}</b>…`;
      const how = {
        ace: "cliquez sur « Cibler » à côté d'un joueur.",
        two: "cliquez sur « Cibler » à côté d'un joueur.",
        eight: this.eightSel.length ? "choisissez la 2e carte (autre joueur)." : "choisissez une 1re carte.",
        queen: "cliquez sur la carte à regarder.",
      }[pe.kind];
      return `${prefix}Effet <b>${EFFECT_LABELS[pe.kind]}</b> : ${how}`;
    }
    if (v.activePlayerId === v.you) {
      if (v.turnStep === "choose") return `${prefix}<b>À vous !</b> Piochez, prenez la défausse${v.phase === "turn" ? " ou annoncez la fermeture" : ""}.`;
      return `${prefix}Échangez avec une de vos cartes${v.held?.source === "pile" ? " ou cliquez sur la défausse pour la défausser" : ""}.`;
    }
    if (this.pairMode) return `${prefix}Cliquez sur la carte de votre jeu qui forme une paire avec la défausse.`;
    return `${prefix}Tour de <b>${name(v.activePlayerId)}</b>.`;
  }

  private renderBoard(v: GameView): string {
    const me = v.players.find((p) => p.id === v.you);
    if (!me) return "";
    const others = v.players.filter((p) => p.id !== v.you);
    const myTurn = v.activePlayerId === v.you && !v.pendingEffect;
    const inPlay = v.phase === "turn" || v.phase === "final";
    const canDraw = inPlay && myTurn && v.turnStep === "choose";
    // Carte piochée en main : cliquer sur la défausse la défausse directement.
    const canDiscardHeld = inPlay && myTurn && v.turnStep === "holding" && v.held?.source === "pile";
    const discardAction = canDiscardHeld ? "discard" : "draw-discard";
    const discardEnabled = canDiscardHeld || (canDraw && !!v.discardTop);
    const canPair = inPlay && !myTurn && v.activePlayerId !== v.you && !me.closed && !v.pendingEffect && !!v.discardTop;

    const opponents = others
      .map(
        (p) => `
<div class="opponent ${p.id === v.activePlayerId ? "is-active" : ""} ${p.closed ? "is-closed" : ""}">
  <div class="op-head"><span class="op-name">${esc(p.name)}</span>${this.playerBadges(v, p)}${this.targetButton(v, p)}</div>
  ${this.renderGrid(v, p, false)}
</div>`,
      )
      .join("");

    const held = v.held
      ? `<div class="held ${this.hiddenCls("held")}" data-loc="held"><span class="label">${v.activePlayerId === v.you ? "Votre carte" : "Carte tenue"}</span>${card(v.held.card, "lift")}</div>`
      : "";

    const actions: string[] = [];
    if (canDraw && v.phase === "turn") actions.push(`<button class="danger" data-action="close">🔒 Annoncer la fermeture</button>`);
    if (myTurn && v.turnStep === "holding" && v.held?.source === "pile")
      actions.push(`<button data-action="discard">Défausser la carte</button>`);
    if (canPair)
      actions.push(`<button class="${this.pairMode ? "primary" : ""}" data-action="pair-mode">${this.pairMode ? "Annuler la paire" : "🃏 Tenter une paire"}</button>`);
    if (v.pendingEffect?.ownerId === v.you) actions.push(`<button class="ghost" data-action="skip-effect">Passer l'effet</button>`);

    const over =
      v.phase === "over"
        ? `<div class="scoreboard"><h2>Résultats</h2><ol>${this.rankingOf(v)
            .map((id) => v.players.find((p) => p.id === id))
            .filter((p): p is PlayerView => !!p)
            .map((p) => {
              const penalized = v.closerPenalized && p.id === v.closerId;
              const win = v.winners.includes(p.id);
              return `<li class="${win ? "win" : ""} ${penalized ? "penalized" : ""}">${win ? "🏆 " : ""}${esc(p.name)} — <b>${p.score ?? 0}</b> pts${
                penalized ? ` <span class="penalty">🔒 a fermé avec plus de ${CLOSER_MAX_SCORE} pts : perdu d'office</span>` : ""
              }</li>`;
            })
            .join("")}</ol>${
            v.hostId === v.you ? `<button class="primary" data-action="restart">Rejouer</button>` : `<p class="muted">L'hôte peut relancer une partie.</p>`
          }<button class="ghost" data-action="leave">Quitter</button></div>`
        : "";

    return `
<div class="board">
  <header class="topbar">
    <span class="brand">Damyn</span>
    <span class="code"><span class="lbl">Salon </span><b>${esc(v.roomCode)}</b></span>
    <span id="timer" class="timer"></span>
    <span class="net ${this.online ? "on" : "off"}" title="${this.online ? "en ligne" : "reconnexion…"}">●<span class="lbl">${this.online ? " en ligne" : " reconnexion…"}</span></span>
    <button class="ghost small" data-action="rules" aria-label="Règles">📖<span class="lbl"> Règles</span></button>
    <button class="ghost small" data-action="cards" aria-label="Mes cartes">🎨<span class="lbl"> Cartes</span></button>
    <button class="ghost small" data-action="leave" aria-label="Quitter">✕<span class="lbl"> Quitter</span></button>
  </header>
  <section class="opponents">${opponents}</section>
  <section class="table">
    <div class="stack">
      <button class="pile" data-loc="pile" data-action="draw-pile" ${canDraw ? "" : "disabled"} aria-label="Pioche">
        ${v.pileCount > 0 ? cardBack("deck") : '<div class="card placeholder"></div>'}
        <span class="count">${v.pileCount}</span>
      </button>
      <span class="label">Pioche</span>
    </div>
    <div class="stack">
      <button class="discard ${this.hiddenCls("discard")}" data-loc="discard" data-action="${discardAction}" ${discardEnabled ? "" : "disabled"} title="${canDiscardHeld ? "Défausser la carte tenue" : "Prendre la carte de la défausse"}" aria-label="Défausse${v.discardTop ? " : " + cardLabel(v.discardTop) : ""}">
        ${v.discardTop ? card(v.discardTop) : '<div class="card placeholder"></div>'}
        <span class="count">${v.discardCount}</span>
      </button>
      <span class="label">Défausse</span>
    </div>
    ${held}
    <div class="status">${this.statusText(v, me)}</div>
  </section>
  <section class="me ${myTurn ? "is-active" : ""}">
    <div class="op-head"><span class="op-name">${esc(me.name)} <span class="muted">(vous)</span></span>${this.playerBadges(v, me)}${this.targetButton(v, me)}</div>
    <div class="felt">${this.renderGrid(v, me, true)}</div>
    <div class="actions">${actions.join("")}</div>
  </section>
  ${over}
</div>`;
  }
}

function randomCode(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  return [...b].map((x) => letters[x % letters.length]).join("");
}

installAntiInspect();
const root = document.getElementById("app");
if (root) new App(root);
