import PartySocket from "partysocket";
import { PARTY_NAME, type ClientMessage, type ServerMessage } from "../shared/protocol";

const TOKEN_KEY = "damyn.session";

/** Jeton secret de session (aucune donnée de carte) : permet de retrouver sa place après une coupure. */
function sessionToken(): string {
  let t = sessionStorage.getItem(TOKEN_KEY);
  if (!t || !/^[a-f0-9]{32}$/.test(t)) {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    t = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    sessionStorage.setItem(TOKEN_KEY, t);
  }
  return t;
}

export interface ConnectionHandlers {
  onMessage(msg: ServerMessage): void;
  onStatus(status: "open" | "closed"): void;
}

export class GameConnection {
  private readonly socket: PartySocket;
  private stopped = false;

  constructor(
    readonly code: string,
    name: string,
    create: boolean,
    handlers: ConnectionHandlers,
  ) {
    const envHost = import.meta.env.VITE_PARTY_HOST as string | undefined;
    const host = envHost && envHost.length > 0 ? envHost : window.location.host;
    const protocol = envHost ? undefined : window.location.protocol === "https:" ? "wss" : "ws";
    this.socket = new PartySocket({
      host,
      ...(protocol ? { protocol } : {}),
      party: PARTY_NAME,
      room: code,
      id: sessionToken(),
      query: { name, create: create ? "1" : "0" },
    });
    this.socket.addEventListener("open", () => handlers.onStatus("open"));
    this.socket.addEventListener("close", () => {
      if (!this.stopped) handlers.onStatus("closed");
    });
    this.socket.addEventListener("message", (e: MessageEvent) => {
      if (typeof e.data !== "string") return;
      try {
        const msg = JSON.parse(e.data) as ServerMessage;
        if (msg.t === "fatal") this.stop();
        handlers.onMessage(msg);
      } catch {
        /* message ignoré */
      }
    });
  }

  send(msg: ClientMessage): void {
    this.socket.send(JSON.stringify(msg));
  }

  stop(): void {
    this.stopped = true;
    this.socket.close();
  }
}
