import { type Page, expect, test } from "@playwright/test";
import { tableIdFromCode } from "../src/lib/invite";

const ROUND_LIMIT_MS = 25 * 60_000;
const POLL_MS = 1000;
const ACTION_TIMEOUT_MS = 10_000;
const RESULT = /wins$|^Round over$|^No winner$|^You win!$/;
const MY_TURN = /^(Your turn|Play the drawn card or pass|No card to draw: play or pass|Stack a \+2 or take \d+|Wild \+4 on you: take 4 or challenge)$|doubt it or play on$/;

async function openDialogs(page: Page): Promise<string[]> {
  return page.locator('[role="dialog"]').evaluateAll((nodes) => nodes.map((d) => d.querySelector("h2")?.textContent?.trim() ?? ""));
}

async function takeTurn(page: Page, status: string): Promise<string> {
  const hand = page.getByRole("group", { name: /Your hand/ });
  if (status.endsWith("doubt it or play on")) {
    await page.getByRole("button", { name: "Doubt", exact: true }).click({ timeout: ACTION_TIMEOUT_MS });
    return "doubt";
  }
  const labels = await hand.getByRole("button", { name: /, playable$/ }).evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-label") ?? ""));
  const card = labels.find((l) => !/spyglass/i.test(l));
  if (card) {
    await hand.getByRole("button", { name: card, exact: true }).first().click({ timeout: ACTION_TIMEOUT_MS });
    return `play ${card}`;
  }
  const fallback = page.getByRole("button", { name: /^(Take \d+|Draw|Pass)$/ }).first();
  const label = (await fallback.textContent({ timeout: ACTION_TIMEOUT_MS }))?.trim() ?? "";
  await fallback.click({ timeout: ACTION_TIMEOUT_MS });
  return label;
}

test("a live round on Sepolia deals, plays, reveals and proves itself", async ({ page }, info) => {
  test.skip(!process.env.LIVE, "set LIVE=1 and E2E_BASE_URL to play a real round on Sepolia");
  test.skip(info.project.name !== "desktop", "one live round per run");
  test.setTimeout(ROUND_LIMIT_MS + 5 * 60_000);
  await page.addInitScript(() => {
    window.localStorage.setItem("kc-howto-seen", "1");
    window.localStorage.setItem("kc-table-view", "2d");
  });

  await page.goto("/new");
  await page.getByRole("button", { name: /Deal me in/ }).click();
  await expect(page).toHaveURL(/\/j\/[a-z]+-[a-z]+/, { timeout: 5 * 60_000 });
  const table = tableIdFromCode(new URL(page.url()).pathname.split("/")[2] ?? "");
  expect(table, "the table link has no table code").not.toBeNull();
  info.annotations.push({ type: "table", description: String(table) });

  const status = page.locator(".kc-status");
  const deadline = Date.now() + ROUND_LIMIT_MS;
  let handOpened = false;
  let moves = 0;
  let result = "";
  while (Date.now() < deadline) {
    const dialogs = await openDialogs(page);
    result = dialogs.find((d) => RESULT.test(d)) ?? "";
    if (result) break;
    if (dialogs.includes("Pick a colour")) {
      await page.getByRole("dialog", { name: "Pick a colour" }).getByRole("button").first().click({ timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
    } else if (dialogs.length > 0) {
      await page.keyboard.press("Escape");
    } else {
      const text = ((await status.textContent()) ?? "").trim();
      const labels = await page.getByRole("group", { name: /Your hand/ }).getByRole("button").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-label") ?? ""));
      if (labels.some((l) => l && l !== "Card being decrypted")) handOpened = true;
      if (MY_TURN.test(text)) {
        const move = await takeTurn(page, text).catch((error: Error) => `missed: ${error.message.split("\n")[0]}`);
        info.annotations.push({ type: "move", description: `${text} -> ${move}` });
        moves += 1;
      }
    }
    await page.waitForTimeout(POLL_MS);
  }

  expect(result, "the round did not finish in time").not.toBe("");
  expect(handOpened, "my hand never decrypted in the browser").toBe(true);
  expect(moves, "I never got a turn").toBeGreaterThan(0);
  info.annotations.push({ type: "result", description: result });

  const over = page.getByRole("dialog", { name: RESULT });
  await over.getByRole("button", { name: "Check this round yourself" }).click();
  const proof = over.getByRole("list", { name: "Proof of this round" });
  await expect(proof).toBeVisible({ timeout: 2 * 60_000 });
  for (const [type, name] of [["deal", /Deal transaction on Etherscan/], ["settle", /Settle transaction on Etherscan/]] as const) {
    const link = proof.getByRole("link", { name });
    await expect(link).toBeVisible();
    const tx = /\/tx\/(0x[0-9a-fA-F]{64})$/.exec((await link.getAttribute("href")) ?? "")?.[1];
    expect(tx, `the ${type} link has no transaction hash`).toBeDefined();
    info.annotations.push({ type, description: tx ?? "" });
  }
});
