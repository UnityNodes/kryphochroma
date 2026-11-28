import { kryphoTableAbi } from "@kryphochroma/abi";
import { type AbiEvent, type Hex, type Log, type PublicClient, decodeFunctionData, getAbiItem, pad, toEventSelector, toHex } from "viem";
import { type RevealedSeat, bitCount, revealedRound } from "./secrets";

export const PROOF_CHUNK_BLOCKS = 10_000n;
export const PROOF_MAX_CHUNKS = 20;

const selectorOf = (name: "TableCreated" | "ShuffleProgress" | "Dealt" | "RoundSettled"): Hex => toEventSelector(getAbiItem({ abi: kryphoTableAbi, name }) as AbiEvent);

const SELECTORS = {
  created: selectorOf("TableCreated"),
  draw: selectorOf("ShuffleProgress"),
  dealt: selectorOf("Dealt"),
  settled: selectorOf("RoundSettled"),
} as const;

export interface RoundTrail {
  readonly created: Hex | null;
  readonly draws: readonly Hex[];
  readonly dealt: Hex | null;
  readonly settled: Hex | null;
  readonly complete: boolean;
}

export interface RoundProof {
  readonly trail: RoundTrail;
  readonly hands: readonly RevealedSeat[] | null;
}

type ProofClient = Pick<PublicClient, "getBlockNumber" | "request" | "getTransaction" | "readContract">;

interface RpcLog {
  readonly topics: readonly Hex[];
  readonly transactionHash: Hex | null;
  readonly blockNumber: Hex | null;
  readonly logIndex: Hex | null;
}

export interface ProofOptions extends WalkOptions {
  readonly cleartextsOf?: (client: ProofClient, settled: Hex) => Promise<Hex | null>;
}

const byPosition = (a: Log, b: Log): number => {
  const block = (a.blockNumber ?? 0n) - (b.blockNumber ?? 0n);
  return block !== 0n ? (block < 0n ? -1 : 1) : (a.logIndex ?? 0) - (b.logIndex ?? 0);
};

export function roundTrail(logs: readonly Log[], id: bigint): RoundTrail {
  const idTopic = pad(toHex(id), { size: 32 }).toLowerCase();
  const mine = logs.filter((l) => l.topics[1]?.toLowerCase() === idTopic && l.transactionHash).sort(byPosition);
  const of = (selector: Hex) => mine.filter((l) => l.topics[0] === selector);
  const settledLog = of(SELECTORS.settled).at(-1) ?? null;
  const settledAt = settledLog?.blockNumber ?? null;
  const dealtLog = of(SELECTORS.dealt).filter((l) => settledAt === null || (l.blockNumber ?? 0n) <= settledAt).at(-1) ?? null;
  const created = of(SELECTORS.created)[0]?.transactionHash ?? null;
  return {
    created,
    draws: [...new Set(of(SELECTORS.draw).map((l) => l.transactionHash as Hex))],
    dealt: dealtLog?.transactionHash ?? null,
    settled: settledLog?.transactionHash ?? null,
    complete: created !== null,
  };
}

async function finishRevealCleartexts(client: ProofClient, settled: Hex): Promise<Hex | null> {
  const tx = await client.getTransaction({ hash: settled });
  try {
    const call = decodeFunctionData({ abi: kryphoTableAbi, data: tx.input });
    return call.functionName === "finishReveal" ? call.args[1] : null;
  } catch {
    return null;
  }
}

async function cardsLeft(client: ProofClient, table: Hex, id: bigint): Promise<number[]> {
  const info = (await client.readContract({ address: table, abi: kryphoTableAbi, functionName: "getTable", args: [id] })) as { joined: number };
  const seats = await Promise.all(
    Array.from({ length: Number(info.joined) }, (_, seat) => client.readContract({ address: table, abi: kryphoTableAbi, functionName: "getSeat", args: [id, seat] }) as Promise<{ slots: number }>),
  );
  return seats.map((s) => bitCount(Number(s.slots)));
}

async function logsBetween(client: ProofClient, table: Hex, from: bigint, to: bigint, idTopic: Hex): Promise<Log[]> {
  const raw = (await client.request({
    method: "eth_getLogs",
    params: [{ address: table, fromBlock: toHex(from), toBlock: toHex(to), topics: [Object.values(SELECTORS), idTopic] }],
  } as never)) as readonly RpcLog[];
  return raw.map((l) => ({ ...l, topics: [...l.topics], blockNumber: l.blockNumber ? BigInt(l.blockNumber) : null, logIndex: l.logIndex ? Number(l.logIndex) : null }) as unknown as Log);
}

export interface WalkOptions {
  readonly chunk?: bigint;
  readonly maxChunks?: number;
}

/** Public nodes cap how many blocks one log query may span, and a table from the ready pool can wait days before anyone sits down, so the search walks back from the latest block in fixed chunks and stops at the table's creation or as soon as the caller has what it needs. */
async function walkBack(client: ProofClient, table: Hex, id: bigint, enough: (found: readonly Log[]) => boolean, options: WalkOptions): Promise<Log[]> {
  const chunk = options.chunk ?? PROOF_CHUNK_BLOCKS;
  const maxChunks = options.maxChunks ?? PROOF_MAX_CHUNKS;
  const idTopic = pad(toHex(id), { size: 32 });
  const logs: Log[] = [];
  let to = await client.getBlockNumber();
  for (let i = 0; i < maxChunks; i++) {
    const from = to >= chunk ? to - chunk + 1n : 0n;
    const found = await logsBetween(client, table, from, to, idTopic);
    logs.push(...found);
    if (enough(found) || found.some((l) => l.topics[0] === SELECTORS.created) || from === 0n) break;
    to = from - 1n;
  }
  return logs;
}

const isSettle = (l: Log): boolean => l.topics[0] === SELECTORS.settled;

export async function findSettled(client: ProofClient, table: Hex, id: bigint, options: WalkOptions = {}): Promise<Log | null> {
  const logs = await walkBack(client, table, id, (found) => found.some(isSettle), options);
  return logs.filter(isSettle).sort(byPosition).at(-1) ?? null;
}

export async function loadRoundProof(client: ProofClient, table: Hex, id: bigint, options: ProofOptions = {}): Promise<RoundProof> {
  const logs = await walkBack(client, table, id, () => false, options);
  const trail = roundTrail(logs, id);
  if (!trail.settled) return { trail, hands: null };
  const cleartexts = await (options.cleartextsOf ?? finishRevealCleartexts)(client, trail.settled);
  if (!cleartexts) return { trail, hands: null };
  return { trail, hands: revealedRound(cleartexts, await cardsLeft(client, table, id)) };
}
