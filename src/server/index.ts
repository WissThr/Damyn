/**
 * Point d'entrée Cloudflare Worker + Durable Object PartyServer.
 * Une room (code à 4 lettres) = une instance DamynServer = une partie.
 */
import { routePartykitRequest, Server, type Connection, type ConnectionContext, type WSMessage } from "partyserver";
import { CLOSE_CODES, ROOM_CODE_REGEX, type ChatMessage, type ServerMessage } from "../shared/protocol";
import { parseCommand } from "./domain/commands/CommandParser";
import { Game, sanitizeName } from "./domain/Game";
import type { GameEvent, GameObserver } from "./domain/observer/GameSubject";
import { RuleError, type FxRec, type Rng } from "./domain/types";
import { ViewProjector } from "./domain/ViewProjector";

export interface Env {
  Damyn: DurableObjectNamespace<DamynServer>;
  ALLOWED_ORIGINS?: string;
}

/** Aléa cryptographique sans biais (rejet). */
const cryptoRng: Rng = {
  int(max: number): number {
    if (max <= 1) return 0;
    const limit = Math.floor(0x1_0000_0000 / max) * max;
    const buf = new Uint32Array(1);
    let x: number;
    do {
      crypto.getRandomValues(buf);
      x = buf[0] as number;
    } while (x >= limit);
    return x % max;
  },
};

function send(conn: Connection, msg: ServerMessage): void {
  try {
    conn.send(JSON.stringify(msg));
  } catch {
    /* socket déjà fermée */
  }
}

/** Observateur concret : une connexion WebSocket ne reçoit que SA vue filtrée. */
class ConnectionObserver implements GameObserver {
  constructor(
    readonly conn: Connection,
    readonly playerId: string,
  ) {}
  onStateChanged(game: Game): void {
    send(this.conn, { t: "state", view: ViewProjector.project(game, this.playerId) });
  }
  onEvent(event: GameEvent): void {
    send(this.conn, { t: "event", text: event.text, tone: event.tone });
  }
  onFx(fx: FxRec): void {
    send(this.conn, { t: "fx", fx: ViewProjector.projectFx(fx, this.playerId) });
  }
  onChat(message: ChatMessage, history: boolean): void {
    send(this.conn, history ? { t: "chat", message, history } : { t: "chat", message });
  }
}

/** Limiteur simple par connexion (anti-spam). */
class RateLimiter {
  private tokens = 15;
  private last = Date.now();
  allow(): boolean {
    const now = Date.now();
    this.tokens = Math.min(15, this.tokens + ((now - this.last) / 1000) * 10);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

export class DamynServer extends Server<Env> {
  // Pas d'hibernation : la partie vit en mémoire tant qu'au moins un joueur est connecté.
  static override options = { hibernate: false };

  private game: Game | null = null;
  /** token secret de connexion (sessionStorage du client) -> id public du joueur */
  private readonly tokens = new Map<string, string>();
  private readonly observers = new Map<Connection, ConnectionObserver>();
  private readonly limiters = new WeakMap<Connection, RateLimiter>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  override onConnect(conn: Connection, ctx: ConnectionContext): void {
    const code = this.name;
    const url = new URL(ctx.request.url);
    const name = sanitizeName(url.searchParams.get("name") ?? "");
    const create = url.searchParams.get("create") === "1";
    const fatal = (reason: string, closeCode: number): void => {
      send(conn, { t: "fatal", reason });
      conn.close(closeCode, reason.slice(0, 100));
    };

    if (!ROOM_CODE_REGEX.test(code) || !name || conn.id.length < 16 || conn.id.length > 64) {
      return fatal("Requête invalide.", CLOSE_CODES.badRequest);
    }
    const knownPlayer = this.tokens.get(conn.id);
    if (!this.game) {
      if (!create) return fatal("Partie introuvable. Vérifiez le code.", CLOSE_CODES.roomNotFound);
      this.game = new Game(code, { rng: cryptoRng, now: () => Date.now() });
    } else if (create && !knownPlayer) {
      return fatal("Ce code est déjà utilisé.", CLOSE_CODES.roomTaken);
    }
    const game = this.game;

    let playerId: string;
    if (knownPlayer && game.hasPlayer(knownPlayer)) {
      playerId = knownPlayer;
      game.reconnect(playerId);
    } else {
      try {
        playerId = game.addPlayer(name).id;
      } catch (e) {
        const msg = e instanceof RuleError ? e.message : "Impossible de rejoindre.";
        return fatal(msg, game.state.phase === "lobby" ? CLOSE_CODES.roomFull : CLOSE_CODES.gameInProgress);
      }
      this.tokens.set(conn.id, playerId);
    }

    // Un seul onglet actif par joueur : l'ancienne connexion est remplacée.
    for (const [c, o] of this.observers) {
      if (o.playerId === playerId) {
        this.detach(c);
        c.close(4001, "Connexion remplacée");
      }
    }
    const observer = new ConnectionObserver(conn, playerId);
    this.observers.set(conn, observer);
    this.limiters.set(conn, new RateLimiter());
    game.subject.attach(observer);
    for (const m of game.chatHistory) observer.onChat(m, true);
    game.flush();
    this.schedule();
  }

  override onMessage(conn: Connection, message: WSMessage): void {
    const game = this.game;
    const observer = this.observers.get(conn);
    if (!game || !observer || typeof message !== "string") return;
    if (!this.limiters.get(conn)?.allow()) return send(conn, { t: "rejected", reason: "Trop d'actions, ralentissez." });

    const command = parseCommand(message);
    if (!command) return send(conn, { t: "rejected", reason: "Message invalide." });
    try {
      // Les messages d'une room sont traités séquentiellement : la première tentative reçue l'emporte.
      game.execute(observer.playerId, command);
    } catch (e) {
      if (e instanceof RuleError) send(conn, { t: "rejected", reason: e.message });
      else {
        console.error("Erreur inattendue", e);
        send(conn, { t: "rejected", reason: "Erreur serveur." });
      }
    }
    this.schedule();
  }

  override onClose(conn: Connection): void {
    this.handleGone(conn);
  }

  override onError(conn: Connection): void {
    this.handleGone(conn);
  }

  private handleGone(conn: Connection): void {
    const observer = this.observers.get(conn);
    if (!observer) return;
    this.detach(conn);
    const stillHere = [...this.observers.values()].some((o) => o.playerId === observer.playerId);
    if (!stillHere) this.game?.disconnect(observer.playerId);
    if (this.observers.size === 0) this.cleanup();
    else this.schedule();
  }

  private detach(conn: Connection): void {
    const o = this.observers.get(conn);
    if (o) this.game?.subject.detach(o);
    this.observers.delete(conn);
  }

  /** Plus aucun joueur : la room est nettoyée (le code redevient libre). */
  private cleanup(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.game = null;
    this.tokens.clear();
  }

  /** Un seul minuteur, calé sur la prochaine échéance du domaine. */
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const next = this.game?.nextDeadline();
    if (next == null) return;
    const delay = Math.max(0, next - Date.now()) + 15;
    this.timer = setTimeout(() => {
      this.timer = null;
      try {
        this.game?.tick();
      } catch (e) {
        console.error("Erreur tick", e);
      }
      this.schedule();
    }, delay);
  }
}

function originAllowed(req: Request, env: Env): boolean {
  // Une origine n'a jamais de "/" final : on le retire pour tolérer "https://exemple.fr/" dans la config.
  const allowed = (env.ALLOWED_ORIGINS ?? "*")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (allowed.includes("*")) return true;
  const origin = req.headers.get("Origin");
  return origin !== null && allowed.includes(origin);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const res = await routePartykitRequest(request, env as unknown as Record<string, unknown>, {
      onBeforeConnect: (req, lobby) => {
        if (!originAllowed(req, env)) return new Response("Origine non autorisée", { status: 403 });
        if (!ROOM_CODE_REGEX.test(lobby.name)) return new Response("Code invalide", { status: 400 });
        return undefined;
      },
    });
    return res ?? new Response("Damyn server", { status: 200 });
  },
} satisfies ExportedHandler<Env>;
