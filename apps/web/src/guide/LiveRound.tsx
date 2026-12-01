"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { type LiveRound as Record, parseLiveRound } from "@/lib/liveRound";
import { cn } from "@/lib/utils";

const EXPLORER = "https://sepolia.etherscan.io";
const STALE_HOURS = 36;
const HOUR_MS = 3_600_000;

type View = { readonly state: "loading" } | { readonly state: "none" } | { readonly state: "ready"; readonly record: Record };

function utc(stamp: string): string {
  return `${new Date(stamp).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function Tx({ hash, label }: { readonly hash: Hex; readonly label: string }) {
  return (
    <a href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noopener noreferrer" aria-label={`${label} on Etherscan, opens in a new tab`} className="inline-flex min-h-11 items-center gap-1 text-teal underline decoration-teal/40 underline-offset-2 hover:decoration-teal">
      {label}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

function isStale(record: Record): boolean {
  return Date.now() - Date.parse(record.checkedAt) > STALE_HOURS * HOUR_MS;
}

function Body({ record }: { readonly record: Record }) {
  const { pass, ok, checkedAt } = record;
  const stale = isStale(record);
  return (
    <>
      {pass ? (
        <>
          <p className="mt-1 text-cream/90">
            {utc(pass.finishedAt)} · table {pass.table} · {pass.result} · {Math.max(1, Math.round(pass.minutes))} min from opening the site to the proof
          </p>
          <p className="flex flex-wrap gap-x-4">
            <Tx hash={pass.deal} label="Deal transaction" />
            <Tx hash={pass.settle} label="Settle transaction" />
          </p>
        </>
      ) : (
        <p className="mt-1">No passing round recorded yet.</p>
      )}
      {!ok && <p className="mt-1">The latest check, {utc(checkedAt)}, did not finish its round.</p>}
      {stale && <p className="mt-1">No check has run since {utc(checkedAt)}.</p>}
    </>
  );
}

export function LiveRound() {
  const [view, setView] = useState<View>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    fetch("/api/live-round")
      .then(async (res) => (res.ok ? parseLiveRound(await res.json()) : null))
      .catch(() => null)
      .then((record) => alive && setView(record ? { state: "ready", record } : { state: "none" }));
    return () => {
      alive = false;
    };
  }, []);
  const good = view.state === "ready" && view.record.ok && view.record.pass !== null && !isStale(view.record);
  return (
    <aside className={cn("my-5 rounded-md border px-4 py-3 text-sm", good ? "border-teal/40 bg-teal/10" : "border-brass/35 bg-brass/10")} aria-live="polite">
      <b className="block text-cream">Last automated round on Sepolia</b>
      <div className="text-muted">
        {view.state === "loading" && <p className="mt-1">Reading the last check…</p>}
        {view.state === "none" && <p className="mt-1">No automated round recorded on this server yet.</p>}
        {view.state === "ready" && <Body record={view.record} />}
      </div>
    </aside>
  );
}
