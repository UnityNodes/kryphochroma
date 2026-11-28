import type { Hex } from "viem";

const WORD = 64;
const SEAT_HEADER = 2;

export interface RevealedSeat {
  readonly honest: boolean;
  readonly secret: number;
  readonly cards: readonly number[];
}

/** The reveal proof lists, seat by seat, the honesty bit, the secret colour and then every card left in the hand, one 32 byte word each. The length must match the hands exactly, so a proof read against the wrong seats is refused instead of shifting every card by a word. */
export function revealedRound(cleartexts: Hex, cardsLeft: readonly number[]): RevealedSeat[] | null {
  const words = cleartexts.slice(2);
  const wordAt = (index: number): number => Number.parseInt(words.slice(index * WORD + WORD - 2, (index + 1) * WORD), 16);
  const total = cardsLeft.reduce((sum, cards) => sum + SEAT_HEADER + cards, 0);
  if (words.length !== total * WORD) return null;
  const seats: RevealedSeat[] = [];
  let at = 0;
  for (const count of cardsLeft) {
    const cards = Array.from({ length: count }, (_, i) => wordAt(at + SEAT_HEADER + i));
    seats.push({ honest: wordAt(at) !== 0, secret: wordAt(at + 1), cards });
    at += SEAT_HEADER + count;
  }
  return seats;
}

export function revealedSecrets(cleartexts: Hex, cardsLeft: readonly number[]): number[] | null {
  return revealedRound(cleartexts, cardsLeft)?.map((seat) => seat.secret) ?? null;
}

export function bitCount(mask: number): number {
  let count = 0;
  for (let bits = mask >>> 0; bits > 0; bits >>>= 1) count += bits & 1;
  return count;
}
