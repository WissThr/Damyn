/**
 * Validation stricte des messages entrants (données non fiables) -> Command.
 * Toute forme inattendue est rejetée avant d'atteindre le domaine.
 */
import type { EffectTarget, SlotRef } from "../../../shared/protocol";
import { CHAT_MAX_LENGTH } from "../../../shared/protocol";
import {
  ChatCommand,
  CloseGameCommand,
  DiscardHeldCommand,
  DrawCommand,
  MemorizeCommand,
  PairAttemptCommand,
  ResolveEffectCommand,
  RestartCommand,
  SkipEffectCommand,
  StartGameCommand,
  SwapCommand,
  UpdateSettingsCommand,
  type Command,
} from "./Command";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isSlot = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 64;
const isId = (v: unknown): v is string => typeof v === "string" && /^p_[a-z0-9]{10}$/.test(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function slotRef(v: unknown): SlotRef | null {
  if (!isObj(v) || !isId(v.playerId) || !isSlot(v.slot)) return null;
  return { playerId: v.playerId, slot: v.slot };
}

function effectTarget(v: unknown): EffectTarget | null {
  if (!isObj(v)) return null;
  switch (v.kind) {
    case "player":
      return isId(v.playerId) ? { kind: "player", playerId: v.playerId } : null;
    case "slot": {
      const ref = slotRef(v.ref);
      return ref ? { kind: "slot", ref } : null;
    }
    case "swap": {
      const a = slotRef(v.a);
      const b = slotRef(v.b);
      return a && b ? { kind: "swap", a, b } : null;
    }
    default:
      return null;
  }
}

export function parseCommand(raw: string): Command | null {
  if (raw.length > 2048) return null;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(m)) return null;
  switch (m.t) {
    case "settings": {
      const s = m.settings;
      if (!isObj(s) || !isNum(s.visibleTps) || !isNum(s.actionTps)) return null;
      return new UpdateSettingsCommand({ visibleTps: s.visibleTps, actionTps: s.actionTps });
    }
    case "start":
      return new StartGameCommand();
    case "memorize": {
      const s = m.slots;
      if (!Array.isArray(s) || s.length !== 2 || !isSlot(s[0]) || !isSlot(s[1])) return null;
      return new MemorizeCommand([s[0], s[1]]);
    }
    case "draw":
      return m.source === "pile" || m.source === "discard" ? new DrawCommand(m.source) : null;
    case "swap":
      return isSlot(m.slot) ? new SwapCommand(m.slot) : null;
    case "discard":
      return new DiscardHeldCommand();
    case "close":
      return new CloseGameCommand();
    case "pair":
      return isSlot(m.slot) && Number.isInteger(m.discardVersion)
        ? new PairAttemptCommand(m.slot, m.discardVersion as number)
        : null;
    case "effect": {
      const target = effectTarget(m.target);
      return target ? new ResolveEffectCommand(target) : null;
    }
    case "skipEffect":
      return new SkipEffectCommand();
    case "restart":
      return new RestartCommand();
    case "chat":
      return typeof m.text === "string" && m.text.length <= CHAT_MAX_LENGTH * 2 ? new ChatCommand(m.text) : null;
    default:
      return null;
  }
}
