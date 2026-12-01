import { describe, expect, it } from "vitest";
import { parseLiveRound } from "@/lib/liveRound";

const DEAL = `0x${"a".repeat(64)}`;
const SETTLE = `0x${"b".repeat(64)}`;
const PASS = { finishedAt: "2026-12-02T07:16:40Z", table: 412, result: "Mira wins", minutes: 7, deal: DEAL, settle: SETTLE };

describe("live round record", () => {
  it("reads a passing check with its round", () => {
    expect(parseLiveRound({ checkedAt: "2026-12-02T07:16:40Z", ok: true, pass: PASS })).toEqual({ checkedAt: "2026-12-02T07:16:40Z", ok: true, pass: PASS });
  });

  it("keeps the last passing round when the latest check failed", () => {
    expect(parseLiveRound({ checkedAt: "2026-12-03T07:40:00Z", ok: false, pass: PASS })?.pass?.table).toBe(412);
    expect(parseLiveRound({ checkedAt: "2026-12-03T07:40:00Z", ok: false, pass: null })).toEqual({ checkedAt: "2026-12-03T07:40:00Z", ok: false, pass: null });
  });

  it("drops a round whose links or numbers are not what the check writes", () => {
    const bad = [
      { ...PASS, deal: "0x1234" },
      { ...PASS, settle: `javascript:alert(1)${"b".repeat(64)}` },
      { ...PASS, table: -1 },
      { ...PASS, table: 1.5 },
      { ...PASS, minutes: Number.NaN },
      { ...PASS, finishedAt: "yesterday" },
      { ...PASS, result: "x".repeat(81) },
    ];
    for (const pass of bad) expect(parseLiveRound({ checkedAt: "2026-12-02T07:16:40Z", ok: true, pass })?.pass).toBeNull();
  });

  it("refuses a record that is not one", () => {
    expect(parseLiveRound(null)).toBeNull();
    expect(parseLiveRound("ok")).toBeNull();
    expect(parseLiveRound({ ok: true })).toBeNull();
    expect(parseLiveRound({ checkedAt: "soon", ok: true, pass: PASS })).toBeNull();
    expect(parseLiveRound({ checkedAt: "2026-12-02T07:16:40Z", ok: "yes", pass: PASS })).toBeNull();
  });
});
