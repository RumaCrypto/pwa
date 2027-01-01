import type { Hex } from "viem";
import type { LinkApi } from "./client";

/** The server checks a link once every 5 seconds, and its node may be a little behind the phone's. */
const WAITS_S = [6, 12, 24, 48];

/** Tells the server about a confirmed transfer, again until it says "completed". Never throws. */
export async function reportPaid(id: string, hash: Hex, verify: LinkApi["verify"]): Promise<void> {
  for (const wait of [...WAITS_S, null]) {
    const link = await verify(id, hash).catch(() => null);
    if (link?.status === "completed" || wait === null) return;
    await new Promise((resolve) => setTimeout(resolve, wait * 1_000));
  }
}
