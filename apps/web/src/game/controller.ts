import type { GameState, Move } from "@kryphochroma/rules";
import type { Anchors } from "./flight";
import type { FeedLine } from "./offline";
import type { PlayingTransition } from "./useTransitionQueue";
import type { RoundProof } from "@/chain/proof";

export interface TableController {
  readonly mode: "practice" | "chain";
  readonly state: GameState;
  readonly me: number;
  readonly names: readonly string[];
  readonly avatars?: readonly (string | null)[];
  readonly busy: boolean;
  readonly feed: readonly FeedLine[];
  readonly anchors: Anchors;
  readonly playing?: PlayingTransition | null;
  readonly act: (move: Move) => Promise<string | null>;
  readonly catchSeat: (target: number) => void;
  readonly restart?: () => void;
  readonly chips?: readonly string[];
  readonly watching?: boolean;
  readonly secretColor?: number | null;
  readonly peek?: { readonly seat: number; readonly slot: number; readonly card: number | null; readonly landed?: boolean } | null;
  readonly clearPeek?: () => void;
  readonly sonar?: SonarReading | null;
  readonly clearSonar?: () => void;
  readonly sync?: ChainSync | null;
  readonly verifying?: boolean;
  readonly loadProof?: () => Promise<RoundProof>;
  readonly resultMissing?: boolean;
}

export interface ChainSync {
  readonly pendingMoves: number;
  readonly chainStage: number;
  readonly revealPrepared: number;
  readonly seats: number;
  readonly refillStep: number;
  readonly refillTotal: number;
}

export interface SonarReading {
  readonly target: number;
  readonly color: number;
  readonly count: number | null;
}
