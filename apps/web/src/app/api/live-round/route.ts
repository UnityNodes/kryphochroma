import { readFile } from "node:fs/promises";
import { parseLiveRound } from "@/lib/liveRound";

export const dynamic = "force-dynamic";

const HEADERS = { "cache-control": "public, max-age=300" };

export async function GET(): Promise<Response> {
  const file = process.env.LIVE_ROUND_FILE;
  if (!file) return Response.json({ error: "no live round check on this server" }, { status: 404 });
  try {
    const record = parseLiveRound(JSON.parse(await readFile(file, "utf8")));
    if (!record) return Response.json({ error: "no live round recorded yet" }, { status: 404 });
    return Response.json(record, { headers: HEADERS });
  } catch {
    return Response.json({ error: "no live round recorded yet" }, { status: 404 });
  }
}
