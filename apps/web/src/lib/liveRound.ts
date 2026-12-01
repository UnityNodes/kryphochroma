import type { Hex } from "viem";

export interface LivePass {
  readonly finishedAt: string;
  readonly table: number;
  readonly result: string;
  readonly minutes: number;
  readonly deal: Hex;
  readonly settle: Hex;
}

export interface LiveRound {
  readonly checkedAt: string;
  readonly ok: boolean;
  readonly pass: LivePass | null;
}

const HASH = /^0x[0-9a-fA-F]{64}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const MAX_RESULT = 80;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStamp(value: unknown): value is string {
  return typeof value === "string" && STAMP.test(value) && !Number.isNaN(Date.parse(value));
}

function parsePass(raw: unknown): LivePass | null {
  if (!isRecord(raw)) return null;
  const { finishedAt, table, result, minutes, deal, settle } = raw;
  if (!isStamp(finishedAt)) return null;
  if (typeof table !== "number" || !Number.isSafeInteger(table) || table < 0) return null;
  if (typeof result !== "string" || result.length === 0 || result.length > MAX_RESULT) return null;
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 0) return null;
  if (typeof deal !== "string" || !HASH.test(deal) || typeof settle !== "string" || !HASH.test(settle)) return null;
  return { finishedAt, table, result, minutes, deal: deal as Hex, settle: settle as Hex };
}

export function parseLiveRound(raw: unknown): LiveRound | null {
  if (!isRecord(raw) || !isStamp(raw.checkedAt) || typeof raw.ok !== "boolean") return null;
  return { checkedAt: raw.checkedAt, ok: raw.ok, pass: parsePass(raw.pass) };
}
