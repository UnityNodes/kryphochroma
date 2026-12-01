const BOTS_URL = process.env.BOTS_URL ?? "http://127.0.0.1:3320";
const WINDOW_MS = 60_000;
const LIMIT_PER_WINDOW = 6;
const RESERVE_LIMIT_PER_WINDOW = 10;
const ACT_LIMIT_PER_WINDOW = 240;
const STREAM_LIMIT_PER_WINDOW = 30;
const OPEN_LIMIT_PER_WINDOW = 30;
const PROFILES_LIMIT_PER_WINDOW = 60;
const RPC_LIMIT_PER_WINDOW = 900;
const GLOBAL_LIMIT_PER_WINDOW: Record<string, number> = { "/rpc": 30_000, "/drip": 60, "/quick": 60, "/fill": 60, "/act": 6000, "/stream": 600, "/open": 600, "/profile": 120, "/profiles": 1200, "/friends": 120, "/seat": 120 };
const PRUNE_EVERY = 500;
const DAY_MS = 86_400_000;
const DAILY_LIMIT_PER_NETWORK: Readonly<Record<string, number>> = { "/seat": 40, "/quick": 40, "/friends": 40, "/fill": 40, "/drip": 10 };
const IPV6_DAILY_GROUPS = 3;
const daily = new Map<string, number>();
let dailyDay = -1;
const UPSTREAM_TIMEOUT_MS: Record<string, number> = { "/fill": 120_000, "/drip": 60_000, "/quick": 30_000, "/friends": 30_000, "/act": 15_000, "/seat": 30_000 };
const hits = new Map<string, number[]>();
let calls = 0;

function prune(now: number): void {
  for (const [key, times] of hits) {
    const recent = times.filter((t) => now - t < WINDOW_MS);
    if (recent.length === 0) hits.delete(key);
    else hits.set(key, recent);
  }
}

export function allowed(key: string, limit: number, now: number): boolean {
  calls += 1;
  if (calls % PRUNE_EVERY === 0) prune(now);
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) return false;
  recent.push(now);
  hits.set(key, recent);
  return true;
}

function rollDay(now: number): void {
  const day = Math.floor(now / DAY_MS);
  if (day === dailyDay) return;
  daily.clear();
  dailyDay = day;
}

export function usedToday(key: string, now: number): number {
  rollDay(now);
  return daily.get(key) ?? 0;
}

/** Every service call that spends test ETH is also counted per network per day, so one caller can not use up the daily allowance every judge shares. */
function spendToday(key: string, now: number): void {
  rollDay(now);
  daily.set(key, (daily.get(key) ?? 0) + 1);
}

/** A call the service turned down before counting it, such as a pool that is still warming up, gives its slot back, so retries do not use up a shared network's day. */
function refundToday(key: string, day: number): void {
  if (day !== dailyDay) return;
  const used = daily.get(key) ?? 0;
  if (used <= 1) daily.delete(key);
  else daily.set(key, used - 1);
}

/** Only a reply the service gives before it counts or sends anything is free; an error can come after a transaction was sent or a service allowance was used, so it is counted. */
export function spentSomething(status: number, data: unknown): boolean {
  if (status !== 200 || typeof data !== "object" || data === null) return true;
  const reply = data as Record<string, unknown>;
  return reply.ok !== false && reply.warming === undefined;
}

const MAPPED_IPV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const IPV6_GROUPS = 8;

function ipv6Groups(ip: string): string[] | null {
  const parts = ip.toLowerCase().split("::");
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(":") : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const missing = IPV6_GROUPS - head.length - tail.length;
  if (parts.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array.from({ length: parts.length === 2 ? missing : 0 }, () => "0"), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => Number.parseInt(g, 16).toString(16));
}

/** The same IPv6 address can be written in several ways, so it is expanded before it is cut to a network, or one network would count as several. */
export function normalizeIp(ip: string, groups = 4): string {
  const mapped = MAPPED_IPV4.exec(ip);
  if (mapped?.[1]) return mapped[1];
  if (!ip.includes(":")) return ip;
  const full = ipv6Groups(ip);
  return full ? `${full.slice(0, groups).join(":")}::/${groups * 16}` : ip;
}

function rawIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
}

export function clientIp(request: Request): string {
  return normalizeIp(rawIp(request));
}

/** A host is often handed a whole /48 of IPv6, so a day's allowance follows the /48 and not each /64 inside it. */
export function clientNetwork(request: Request): string {
  return normalizeIp(rawIp(request), IPV6_DAILY_GROUPS);
}

export function sameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return false;
  return new URL(origin).host === request.headers.get("host");
}

interface Admission {
  readonly refused: Response | null;
  readonly dailyKey: string | null;
  readonly day: number;
}

function admission(request: Request, path: string): Admission {
  const refuse = (refused: Response): Admission => ({ refused, dailyKey: null, day: dailyDay });
  if (request.method === "POST" && !sameOrigin(request)) return refuse(Response.json({ error: "cross-site request" }, { status: 403 }));
  const now = Date.now();
  const limit = path === "/rpc" ? RPC_LIMIT_PER_WINDOW : path === "/quick" || path === "/friends" ? RESERVE_LIMIT_PER_WINDOW : path === "/act" ? ACT_LIMIT_PER_WINDOW : path === "/stream" ? STREAM_LIMIT_PER_WINDOW : path === "/open" ? OPEN_LIMIT_PER_WINDOW : path === "/profiles" ? PROFILES_LIMIT_PER_WINDOW : LIMIT_PER_WINDOW;
  if (!allowed(`${path}:${clientIp(request)}`, limit, now)) return refuse(Response.json({ error: "slow down" }, { status: 429 }));
  const dailyLimit = DAILY_LIMIT_PER_NETWORK[path];
  const dailyKey = dailyLimit === undefined ? null : `${path}:${clientNetwork(request)}`;
  if (dailyKey !== null && dailyLimit !== undefined && usedToday(dailyKey, now) >= dailyLimit) return refuse(Response.json({ error: "Your network has used today's free games, come back tomorrow", daily: true }, { status: 429 }));
  if (!allowed(`global:${path}`, GLOBAL_LIMIT_PER_WINDOW[path] ?? LIMIT_PER_WINDOW, now)) return refuse(Response.json({ error: "busy, try again in a minute" }, { status: 429 }));
  if (dailyKey !== null) spendToday(dailyKey, now);
  return { refused: null, dailyKey, day: dailyDay };
}

export function admit(request: Request, path: string): Response | null {
  return admission(request, path).refused;
}

export const botsUrl = BOTS_URL;

export async function forward(request: Request, path: "/drip" | "/fill" | "/act" | "/quick" | "/profile" | "/friends" | "/seat", body: Record<string, unknown>): Promise<Response> {
  const { refused, dailyKey, day } = admission(request, path);
  if (refused) return refused;
  try {
    const res = await fetch(`${BOTS_URL}${path}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS[path] ?? 30_000),
    });
    const data: unknown = await res.json();
    if (dailyKey !== null && !spentSomething(res.status, data)) refundToday(dailyKey, day);
    return Response.json(data, { status: res.status });
  } catch {
    return Response.json({ error: "bots service unavailable" }, { status: 503 });
  }
}
