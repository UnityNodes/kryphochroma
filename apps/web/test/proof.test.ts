import { describe, expect, it } from "vitest";
import { encodeEventTopics, type Hex, type Log, pad, toHex } from "viem";
import { kryphoTableAbi } from "@kryphochroma/abi";
import { revealedRound } from "@/chain/secrets";
import { findSettled, loadRoundProof, roundTrail } from "@/chain/proof";

const word = (n: number) => n.toString(16).padStart(64, "0");
const proof = (seats: readonly (readonly number[])[]) => `0x${seats.flat().map(word).join("")}` as Hex;
const TABLE = "0x26512e9708d904a9B96396C488040153e9d4d773" as Hex;
const txOf = (n: number) => pad(toHex(n), { size: 32 });

function log(eventName: "TableCreated" | "ShuffleProgress" | "Dealt" | "RoundSettled", id: bigint, block: number, tx: number, index = 0): Log {
  const args = eventName === "TableCreated" ? { id, creator: TABLE } : { id };
  const topics = encodeEventTopics({ abi: kryphoTableAbi, eventName, args } as never) as [Hex, ...Hex[]];
  return { address: TABLE, topics, data: "0x", blockNumber: BigInt(block), transactionHash: txOf(tx), logIndex: index, blockHash: txOf(0), transactionIndex: 0, removed: false } as Log;
}

describe("hands opened by the reveal proof", () => {
  it("reads the honesty bit, the secret colour and every card of each seat", () => {
    const cleartexts = proof([
      [1, 3, 0x12, 0x25],
      [0, 0],
      [1, 4, 0x5d],
    ]);
    expect(revealedRound(cleartexts, [2, 0, 1])).toEqual([
      { honest: true, secret: 3, cards: [0x12, 0x25] },
      { honest: false, secret: 0, cards: [] },
      { honest: true, secret: 4, cards: [0x5d] },
    ]);
  });

  it("refuses a proof whose length does not match the hands", () => {
    expect(revealedRound(proof([[1, 3, 0x12]]), [2])).toBeNull();
    expect(revealedRound(proof([[1, 3, 0x12]]), [0])).toBeNull();
  });
});

describe("the trail of one round", () => {
  it("keeps only the table asked for, every draw step once, the last deal and the last settle", () => {
    const logs = [
      log("TableCreated", 7n, 100, 1),
      log("ShuffleProgress", 7n, 101, 2),
      log("ShuffleProgress", 7n, 101, 2, 1),
      log("ShuffleProgress", 7n, 102, 3),
      log("ShuffleProgress", 8n, 102, 9),
      log("Dealt", 7n, 110, 4),
      log("RoundSettled", 7n, 120, 5),
      log("Dealt", 7n, 130, 6),
      log("RoundSettled", 7n, 140, 7),
    ];
    expect(roundTrail(logs, 7n)).toEqual({ created: txOf(1), draws: [txOf(2), txOf(3)], dealt: txOf(6), settled: txOf(7), complete: true });
  });

  it("says when the table was created before the blocks it searched", () => {
    expect(roundTrail([log("RoundSettled", 7n, 140, 7)], 7n)).toMatchObject({ created: null, complete: false });
  });

  it("ignores a deal that came after the round it settles", () => {
    const logs = [log("TableCreated", 7n, 100, 1), log("Dealt", 7n, 110, 4), log("RoundSettled", 7n, 120, 5), log("Dealt", 7n, 130, 6)];
    expect(roundTrail(logs, 7n)).toMatchObject({ dealt: txOf(4), settled: txOf(5) });
  });
});

describe("loading the proof of a round", () => {
  const cleartexts = proof([
    [1, 2, 0x12],
    [0, 4],
  ]);

  function fakeClient(latest: bigint, logs: readonly Log[]) {
    const ranges: [bigint, bigint][] = [];
    return {
      ranges,
      client: {
        getBlockNumber: async () => latest,
        request: async ({ params }: { params: [{ fromBlock: Hex; toBlock: Hex }] }) => {
          const fromBlock = BigInt(params[0].fromBlock);
          const toBlock = BigInt(params[0].toBlock);
          ranges.push([fromBlock, toBlock]);
          return logs
            .filter((l) => (l.blockNumber ?? 0n) >= fromBlock && (l.blockNumber ?? 0n) <= toBlock)
            .map((l) => ({ ...l, blockNumber: toHex(l.blockNumber ?? 0n), logIndex: toHex(l.logIndex ?? 0) }));
        },
        getTransaction: async () => ({ input: "0xdeadbeef" as Hex, to: TABLE }),
        readContract: async ({ functionName, args }: { functionName: string; args: readonly unknown[] }) =>
          functionName === "getTable" ? { joined: 2 } : { slots: (args[1] as number) === 0 ? 1 : 0 },
      },
    };
  }

  it("walks back from the latest block until it finds the table and decodes the proven hands", async () => {
    const logs = [log("TableCreated", 7n, 1_000, 1), log("ShuffleProgress", 7n, 1_010, 2), log("Dealt", 7n, 24_000, 4), log("RoundSettled", 7n, 24_500, 5)];
    const { client, ranges } = fakeClient(25_000n, logs);
    const result = await loadRoundProof(client as never, TABLE, 7n, { chunk: 10_000n, maxChunks: 5, cleartextsOf: async () => cleartexts });
    expect(ranges).toEqual([
      [15_001n, 25_000n],
      [5_001n, 15_000n],
      [0n, 5_000n],
    ]);
    expect(result.trail).toEqual({ created: txOf(1), draws: [txOf(2)], dealt: txOf(4), settled: txOf(5), complete: true });
    expect(result.hands).toEqual([
      { honest: true, secret: 2, cards: [0x12] },
      { honest: false, secret: 4, cards: [] },
    ]);
  });

  it("stops after the last chunk and reports the trail as incomplete", async () => {
    const { client, ranges } = fakeClient(50_000n, [log("RoundSettled", 7n, 49_000, 5)]);
    const result = await loadRoundProof(client as never, TABLE, 7n, { chunk: 10_000n, maxChunks: 2, cleartextsOf: async () => cleartexts });
    expect(ranges).toHaveLength(2);
    expect(result.trail.complete).toBe(false);
  });

  it("keeps the trail when the settle transaction is not a direct finishReveal call", async () => {
    const logs = [log("TableCreated", 7n, 4_000, 1), log("RoundSettled", 7n, 4_500, 5)];
    const { client } = fakeClient(5_000n, logs);
    const result = await loadRoundProof(client as never, TABLE, 7n, { chunk: 10_000n, maxChunks: 2 });
    expect(result.trail.settled).toBe(txOf(5));
    expect(result.hands).toBeNull();
  });

  it("returns no hands when the round has not been settled", async () => {
    const { client } = fakeClient(5_000n, [log("TableCreated", 7n, 4_000, 1)]);
    const result = await loadRoundProof(client as never, TABLE, 7n, { chunk: 10_000n, maxChunks: 2, cleartextsOf: async () => cleartexts });
    expect(result.hands).toBeNull();
  });

  it("finds the settle of an old table and stops walking as soon as it does", async () => {
    const logs = [log("TableCreated", 7n, 1_000, 1), log("RoundSettled", 7n, 13_000, 5)];
    const { client, ranges } = fakeClient(25_000n, logs);
    const settled = await findSettled(client as never, TABLE, 7n, { chunk: 10_000n, maxChunks: 5 });
    expect(ranges).toEqual([
      [15_001n, 25_000n],
      [5_001n, 15_000n],
    ]);
    expect(settled).toMatchObject({ transactionHash: txOf(5), blockNumber: 13_000n });
  });

  it("returns no settle once it reaches the table's creation", async () => {
    const { client, ranges } = fakeClient(25_000n, [log("TableCreated", 7n, 20_000, 1)]);
    expect(await findSettled(client as never, TABLE, 7n, { chunk: 10_000n, maxChunks: 5 })).toBeNull();
    expect(ranges).toHaveLength(1);
  });

  it("returns no settle after the last chunk", async () => {
    const { client, ranges } = fakeClient(50_000n, []);
    expect(await findSettled(client as never, TABLE, 7n, { chunk: 10_000n, maxChunks: 2 })).toBeNull();
    expect(ranges).toHaveLength(2);
  });
});
