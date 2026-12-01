import { afterEach, describe, expect, it, vi } from "vitest";
import { admit, clientNetwork, forward, normalizeIp, sameOrigin, spentSomething } from "@/app/api/proxy";

const post = (ip: string, headers: Record<string, string> = {}) => new Request("https://game.test/api/drip", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-forwarded-for": ip, ...headers } });

describe("api admission", () => {
  it("does not let one address spend the allowance everyone shares", async () => {
    const statuses: (number | null)[] = [];
    for (let i = 0; i < 100; i++) statuses.push(admit(post("10.0.0.1"), "/drip")?.status ?? null);
    expect(statuses.filter((s) => s === null)).toHaveLength(6);
    const others = Array.from({ length: 54 }, (_, i) => admit(post(`10.0.1.${i}`), "/drip"));
    expect(others.every((r) => r === null)).toBe(true);
    const over = admit(post("10.0.2.1"), "/drip");
    expect(over?.status).toBe(429);
    expect(await over?.json()).toEqual({ error: "busy, try again in a minute" });
  });

  it("refuses a cross site post and a malformed origin without throwing", () => {
    expect(admit(new Request("https://game.test/api/act", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }), "/act")?.status).toBe(403);
    expect(sameOrigin(new Request("https://game.test/api/act", { method: "POST", headers: { origin: "null", host: "game.test" } }))).toBe(false);
    expect(sameOrigin(new Request("https://game.test/api/act", { method: "POST", headers: { origin: "https://game.test", host: "game.test" } }))).toBe(true);
  });

  describe("daily allowance per network", () => {
    const MINUTE_MS = 61_000;
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    function seatsUntilRefused(ip: string, start: number): { readonly taken: number; readonly refusal: Response | null } {
      let taken = 0;
      for (let minute = 0; minute < 20; minute++) {
        vi.setSystemTime(start + minute * MINUTE_MS);
        for (let i = 0; i < 6; i++) {
          const refusal = admit(new Request("https://game.test/api/seat", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-forwarded-for": ip } }), "/seat");
          if (refusal) return { taken, refusal };
          taken += 1;
        }
      }
      return { taken, refusal: null };
    }

    it("stops one network after a day's seats and lets it back in the next day", async () => {
      vi.useFakeTimers();
      const day = Date.UTC(2026, 11, 2, 9);
      const first = seatsUntilRefused("10.9.0.1", day);
      expect(first.taken).toBe(40);
      expect(first.refusal?.status).toBe(429);
      expect(await first.refusal?.json()).toMatchObject({ daily: true });
      expect(seatsUntilRefused("10.9.0.2", day + 30 * MINUTE_MS).taken).toBe(40);
      expect(seatsUntilRefused("10.9.0.1", Date.UTC(2026, 11, 3, 0, 1)).taken).toBe(40);
    });

    it("counts every /64 inside one IPv6 /48 as one network", () => {
      vi.useFakeTimers();
      const day = Date.UTC(2026, 11, 4, 9);
      const first = seatsUntilRefused("2001:db8:7:1::5", day);
      const second = seatsUntilRefused("2001:db8:7:2::5", day + 30 * MINUTE_MS);
      expect(first.taken + second.taken).toBe(40);
      expect(clientNetwork(new Request("https://game.test", { headers: { "x-forwarded-for": "2001:db8:7:ffff::1" } }))).toBe("2001:db8:7::/48");
    });

    it("reads every way of writing one IPv6 network as the same network", () => {
      expect(normalizeIp("2001:db8::5", 3)).toBe(normalizeIp("2001:db8:0:1::5", 3));
      expect(normalizeIp("2001:0DB8:0000:0001:0:0:0:5", 3)).toBe("2001:db8:0::/48");
      expect(normalizeIp("2001::5", 3)).not.toBe(normalizeIp("2002::5", 3));
      expect(normalizeIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
      expect(normalizeIp("2001:db8::5")).toBe("2001:db8:0:0::/64");
    });

    it("gives the slot back when the service spent nothing", async () => {
      vi.useFakeTimers();
      const start = Date.UTC(2026, 11, 6, 9);
      const quick = () => forward(new Request("https://game.test/api/quick", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-forwarded-for": "10.9.2.1" } }), "/quick", {});
      vi.stubGlobal("fetch", async () => Response.json({ warming: 2 }));
      for (let minute = 0; minute < 6; minute++) {
        vi.setSystemTime(start + minute * MINUTE_MS);
        for (let i = 0; i < 10; i++) expect((await quick()).status).toBe(200);
      }
      vi.stubGlobal("fetch", async () => Response.json({ id: "7" }));
      const statuses: number[] = [];
      for (let minute = 6; minute < 12; minute++) {
        vi.setSystemTime(start + minute * MINUTE_MS);
        for (let i = 0; i < 10; i++) statuses.push((await quick()).status);
      }
      expect(statuses.filter((s) => s === 200)).toHaveLength(40);
      expect(statuses.filter((s) => s === 429)).toHaveLength(20);
    });

    it("gives back only answers the service turned down before counting them", () => {
      expect(spentSomething(200, { warming: 1 })).toBe(false);
      expect(spentSomething(200, { ok: false, error: "This table is already full" })).toBe(false);
      expect(spentSomething(200, { ok: false, reason: "too-soon" })).toBe(false);
      expect(spentSomething(200, { ok: true, hash: "0x1" })).toBe(true);
      expect(spentSomething(200, { id: "3" })).toBe(true);
      expect(spentSomething(200, { ok: true, reason: "funded" })).toBe(true);
      expect(spentSomething(200, { joined: 0 })).toBe(true);
      expect(spentSomething(400, { error: "bad request" })).toBe(true);
      expect(spentSomething(403, { error: "only a seated player can call the bots" })).toBe(true);
      expect(spentSomething(200, "not json object")).toBe(true);
    });

    it("leaves calls that spend nothing without a daily allowance", () => {
      vi.useFakeTimers();
      const start = Date.UTC(2026, 11, 5, 9);
      let refused = 0;
      for (let minute = 0; minute < 10; minute++) {
        vi.setSystemTime(start + minute * MINUTE_MS);
        for (let i = 0; i < 30; i++) if (admit(new Request("https://game.test/api/open", { headers: { "x-forwarded-for": "10.9.1.1" } }), "/open")) refused += 1;
      }
      expect(refused).toBe(0);
    });
  });
});
