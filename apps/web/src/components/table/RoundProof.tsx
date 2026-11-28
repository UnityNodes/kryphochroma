"use client";

import { CARD_COLORS } from "@kryphochroma/cards";
import { cardLabel } from "@kryphochroma/rules";
import { ExternalLink, FileCheck, ListChecks, Loader2, RotateCw } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { Hex } from "viem";
import { EXPLORER, SOURCIFY, TABLE_ADDRESS } from "@/chain/config";
import type { RoundProof as Proof } from "@/chain/proof";

interface RoundProofProps {
  readonly load: () => Promise<Proof>;
  readonly names: readonly string[];
}

type View = { readonly state: "closed" } | { readonly state: "loading" } | { readonly state: "failed" } | { readonly state: "ready"; readonly proof: Proof };

function Out({ href, label, children }: { readonly href: string; readonly label: string; readonly children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`${label}, opens in a new tab`} className="inline-flex items-center gap-1 text-teal underline decoration-teal/40 underline-offset-2 hover:decoration-teal">
      {children}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

const tx = (hash: Hex) => `${EXPLORER}/tx/${hash}`;

function Step({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <li className="border-t border-cream/10 py-2">
      <p className="font-semibold text-cream">{title}</p>
      <div className="mt-0.5 text-muted">{children}</div>
    </li>
  );
}

function ProofList({ proof, names }: { readonly proof: Proof; readonly names: readonly string[] }) {
  const { trail, hands } = proof;
  const firstDraw = trail.draws[0];
  const lastDraw = trail.draws.at(-1);
  return (
    <ol className="max-h-64 overflow-y-auto pr-1 text-left text-xs" aria-label="Proof of this round" tabIndex={0}>
      <Step title="Every card was drawn inside the contract">
        {trail.draws.length > 0 && firstDraw && lastDraw ? (
          <>
            {trail.draws.length} draw transactions at this table, each card its own <code>FHE.randEuint16</code>: <Out href={tx(firstDraw)} label="First draw transaction on Etherscan">first</Out>
            {trail.draws.length > 1 && (
              <>
                {" "}
                <Out href={tx(lastDraw)} label="Last draw transaction on Etherscan">last</Out>
              </>
            )}
          </>
        ) : (
          "No draw transactions found in the blocks searched."
        )}
        {!trail.complete && " This table is older than the blocks searched, so its first draws may be missing."}
      </Step>
      {trail.dealt && (
        <Step title="Hands dealt, each card sealed to its seat's key">
          <Out href={tx(trail.dealt)} label="Deal transaction on Etherscan">Deal transaction</Out>
        </Step>
      )}
      {trail.settled && (
        <Step title="Every hand opened with a Zama KMS proof">
          <Out href={tx(trail.settled)} label="Settle transaction on Etherscan">Settle transaction</Out>: the contract checked the KMS signatures on these values before scoring.
          {hands ? (
            <ul className="mt-1.5 space-y-1">
              {hands.map((seat, i) => (
                <li key={`seat-${i}`}>
                  <span className="font-semibold text-cream">{names[i] ?? `Seat ${i + 1}`}</span>
                  {seat.honest ? "" : " (lied)"}: {seat.cards.length > 0 ? seat.cards.map(cardLabel).join(", ") : "no cards left"}; secret colour {CARD_COLORS[seat.secret]?.name ?? "unknown"}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1">The proven hands could not be read back from this transaction.</p>
          )}
        </Step>
      )}
      <Step title="The contract source is public">
        <Out href={`${SOURCIFY}/${TABLE_ADDRESS}`} label="Contract source, exact match on Sourcify">Exact match on Sourcify</Out>, including <code>KryphoDeck.sol</code> that draws the cards.
      </Step>
      <li className="border-t border-cream/10 pt-2 text-muted">Cards nobody drew are never decrypted, so the rest of the deck stays sealed for good.</li>
    </ol>
  );
}

export function RoundProof({ load, names }: RoundProofProps) {
  const [view, setView] = useState<View>({ state: "closed" });
  const alive = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const isOpen = view.state !== "closed";
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  useEffect(() => {
    if (isOpen) heading.current?.focus();
  }, [isOpen]);
  const open = useCallback(() => {
    setView({ state: "loading" });
    load()
      .then((proof) => alive.current && setView({ state: "ready", proof }))
      .catch(() => alive.current && setView({ state: "failed" }));
  }, [load]);

  return (
    <div aria-live="polite">
      {!isOpen ? (
        <button type="button" className="inline-flex min-h-11 items-center gap-2 self-center text-sm font-semibold text-teal underline-offset-2 hover:underline" onClick={open}>
          <ListChecks className="size-4" aria-hidden />
          Check this round yourself
        </button>
      ) : (
        <section className="rounded-[4px] border border-cream/10 p-3">
          <h3 ref={heading} tabIndex={-1} className="flex items-center gap-2 text-left text-xs font-semibold tracking-[.08em] text-muted uppercase outline-none">
            <FileCheck className="size-3.5" aria-hidden />
            Proof of this round
          </h3>
          {view.state === "loading" && (
            <p className="mt-2 flex items-center gap-2 text-left text-xs text-muted">
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              Reading this table's transactions from Sepolia…
            </p>
          )}
          {view.state === "failed" && (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-left text-xs text-muted">
              Could not read the chain right now.
              <button type="button" className="inline-flex min-h-11 items-center gap-1 font-semibold text-teal" onClick={open}>
                <RotateCw className="size-3.5" aria-hidden />
                Try again
              </button>
            </p>
          )}
          {view.state === "ready" && <ProofList proof={view.proof} names={names} />}
        </section>
      )}
    </div>
  );
}
